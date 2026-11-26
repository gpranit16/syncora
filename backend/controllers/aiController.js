const db = require('../config/db');
const { getProviderConfig, raceChatCompletion } = require('../services/aiProvider');

const getApiKey = () => getProviderConfig().apiKey;
const getNvidiaApiUrl = () => getProviderConfig().apiUrl;
const getNvidiaModel = () => getProviderConfig().models[0];

const MAX_CONTEXT_MESSAGES = 30;
const MAX_CONTEXT_TASKS = 40;
const MAX_PROMPT_LENGTH = 1000;

/**
 * Robust cleaner to strip all forms of leaked thinking / reasoning / chain-of-thought tokens.
 */
const stripThinking = (text, userQuestion = '') => {
  if (!text || typeof text !== 'string') return '';
  let cleaned = text;

  // 1. Remove XML-style think/thought/reasoning tags (closed and unclosed)
  cleaned = cleaned.replace(/<think>[\s\S]*?<\/think>/gi, '');
  cleaned = cleaned.replace(/<thought>[\s\S]*?<\/thought>/gi, '');
  cleaned = cleaned.replace(/<reasoning>[\s\S]*?<\/reasoning>/gi, '');
  cleaned = cleaned.replace(/<think>[\s\S]*/gi, '');
  cleaned = cleaned.replace(/<\/think>/gi, '');
  cleaned = cleaned.replace(/<\/thought>/gi, '');

  // Strip tool call tags
  cleaned = cleaned.replace(/<\|tool_call_start\|>[\s\S]*?<\|tool_call_end\|>/gi, '');
  cleaned = cleaned.replace(/<\|tool_call_start\|>/gi, '');
  cleaned = cleaned.replace(/<\|tool_call_end\|>/gi, '');

  // 2. Remove "Here's a thinking process:" or similar lead-in blocks
  cleaned = cleaned.replace(/Here(?:'s| is) (?:a |the )?thinking process:?[\s\S]*?(?=\n\n|\r\n\r\n|$)/gi, '');
  cleaned = cleaned.replace(/Thinking Process:?[\s\S]*?(?=\n\n|\r\n\r\n|$)/gi, '');
  cleaned = cleaned.replace(/Thought Process:?[\s\S]*?(?=\n\n|\r\n\r\n|$)/gi, '');

  // 3. Remove conversational meta lead-ins (e.g. "Let's structure the answer:", "Based on the recent messages...")
  cleaned = cleaned.replace(/^(?:Let's structure (?:the answer|the response|this)|Here's (?:how I will|how to) structure|I will (?:now )?structure|Let's organize (?:the answer|this))\s*[:：]?\s*\n*/gi, '');

  // 4. Handle step-by-step reasoning (e.g. "1. Analyze User Input:", "2. Review...", "Possible summary:", "Let's draft it:")
  if (/1\.\s*(?:\*\*)?\s*(?:Analyze|Review|Identify|Determine|Formulate)/i.test(cleaned) ||
      /Possible (?:summary|answer|response):/i.test(cleaned) ||
      /Let's draft (?:it|the summary|the response):/i.test(cleaned)) {
    
    const draftMatch = cleaned.match(/(?:Possible (?:summary|answer|response)|Let's draft (?:it|the summary|the response))\s*[:：]?\s*\n*["'“]?([\s\S]+?)["'”]?\s*(?:\n\s*Check constraints|\n\s*Constraints:|$)/i);
    if (draftMatch && draftMatch[1]) {
      cleaned = draftMatch[1].trim();
    } else {
      const paras = cleaned.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean);
      const filtered = paras.filter(p => !/^(?:\d+\.|\*|Check constraints|Constraints|I'll make sure|Let's draft|Possible summary|I need to output|Analyze User Input)/i.test(p));
      if (filtered.length > 0) {
        cleaned = filtered[filtered.length - 1];
      }
    }
  }

  // 5. Remove conversational chain-of-thought blocks if the model narrates its internal decision process
  const paragraphs = cleaned.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean);
  const reasoningPattern = /^(?:and tags|then final response|i'll reason|i will reason|let me reason|the user is asking|the user asked|based on the (?:context|instruction|rule)|looking at the context|to answer this question|i should respond|i will respond|let's analyze|let's see|first, i need to|determine response|analyze the request|1\.\s*analyze|2\.\s*review|3\.\s*identify|4\.\s*formulate)/i;

  if (paragraphs.length > 1) {
    const nonReasoning = paragraphs.filter(p => !reasoningPattern.test(p));
    if (nonReasoning.length > 0) {
      cleaned = nonReasoning.join('\n\n');
    }
  }

  // Strip leading/trailing leftover quotes
  cleaned = cleaned.replace(/^["'“]+|["'”]+$/g, '').trim();

  // If the extracted text simply echoed the user's question, clear it
  if (userQuestion && cleaned.toLowerCase() === userQuestion.toLowerCase().trim()) {
    cleaned = '';
  }

  return cleaned.trim();
};

/**
 * Fast LLM execution helper with parallel multi-model racing and per-request timeout.
 */
const executeLLMCall = async (systemPrompt, userPrompt, userQuestion = '', options = {}) => {
  return raceChatCompletion({
    systemPrompt,
    userPrompt,
    max_tokens: options.max_tokens || 800,
    temperature: options.temperature !== undefined ? options.temperature : 0.2,
    timeoutMs: options.timeoutMs || 8000,
  });
};

const checkChannelMembership = async (channelId, userId) => {
  const [members] = await db.promise().query(
    `SELECT c.channel_id, c.workspace_id
     FROM channels c
     INNER JOIN workspace_members wm
       ON c.workspace_id = wm.workspace_id
     WHERE c.channel_id = ? AND wm.user_id = ?`,
    [channelId, userId]
  );
  return members[0];
};

const checkDmAccess = async (targetUserId, userId) => {
  const [users] = await db.promise().query(
    `SELECT user_id FROM users WHERE user_id = ?`,
    [targetUserId]
  );
  return users[0];
};

const fetchChannelContext = async (channelId) => {
  const [messages] = await db.promise().query(
    `SELECT m.message_id, m.message_text, m.created_at,
            u.user_id, u.name as username
     FROM messages m
     INNER JOIN users u ON m.sender_id = u.user_id
     WHERE m.channel_id = ? AND m.is_deleted = FALSE
     ORDER BY m.created_at DESC
     LIMIT ?`,
    [channelId, MAX_CONTEXT_MESSAGES]
  );
  return messages.reverse();
};

const fetchDmContext = async (targetUserId, currentUserId) => {
  const [messages] = await db.promise().query(
    `SELECT dm.direct_message_id as message_id, dm.message_text, dm.created_at,
            u.user_id, u.name as username
     FROM direct_messages dm
     INNER JOIN users u ON dm.sender_id = u.user_id
     WHERE (dm.sender_id = ? AND dm.receiver_id = ?)
        OR (dm.sender_id = ? AND dm.receiver_id = ?)
     ORDER BY dm.created_at DESC
     LIMIT ?`,
    [currentUserId, targetUserId, targetUserId, currentUserId, MAX_CONTEXT_MESSAGES]
  );
  return messages.reverse();
};

// ── Channel/DM AI ─────────────────────────────────────────────────────────────

const askAI = async (req, res) => {
  try {
    const { question, context_type, context_id } = req.body;
    const userId = req.user.user_id;

    if (!question) {
      return res.status(400).json({ success: false, message: 'Question is required' });
    }

    if (!getApiKey()) {
      return res.status(500).json({ success: false, message: 'AI API key not configured' });
    }

    let messages = [];

    if (context_type === 'channel' && context_id) {
      const membership = await checkChannelMembership(context_id, userId);
      if (!membership) {
        return res.status(403).json({ success: false, message: 'Not authorized to access this channel' });
      }
      messages = await fetchChannelContext(context_id);
    } else if (context_type === 'dm' && context_id) {
      const access = await checkDmAccess(context_id, userId);
      if (!access) {
        return res.status(403).json({ success: false, message: 'Not authorized to access this direct message' });
      }
      messages = await fetchDmContext(context_id, userId);
    }

    const formattedMessages = messages.map(m => `[${m.username}]: ${m.message_text}`).join('\n');

    const systemPrompt = `You are a helpful, professional AI Assistant in Syncora, a team collaboration workspace.
RULES:
1. Answer directly and concisely based on recent conversation context.
2. NEVER output ASCII/Markdown tables (pipes |). Use clean bullet lists for structured items.
3. If the user greets you, greet them warmly.
4. If info is not in context, state it clearly and concisely.
5. Output ONLY the final response. Never output internal thoughts, reasoning steps, or meta explanations.`;

    const userPrompt = `Recent conversation context:
${formattedMessages || '(No recent messages)'}

User: ${question}`;

    const rawAnswer = await executeLLMCall(systemPrompt, userPrompt, question);
    let answer = stripThinking(rawAnswer, question);
    if (!answer) answer = 'Hello! How can I assist you with this conversation?';

    res.json({ success: true, answer });
  } catch (error) {
    console.error('Error in askAI:', error);
    res.status(500).json({ success: false, message: 'AI service is temporarily unavailable. Please try again.' });
  }
};

// ── Task AI ────────────────────────────────────────────────────────────────────

const fetchTaskContext = async (workspaceId, userId) => {
  const [memberRows] = await db.promise().query(
    "SELECT member_id FROM workspace_members WHERE workspace_id = ? AND user_id = ?",
    [workspaceId, userId]
  );
  if (memberRows.length === 0) return null;

  const [tasks] = await db.promise().query(
    `SELECT
       t.task_id, t.title, t.description, t.status, t.priority, t.due_date, t.created_at,
       assigned.name AS assigned_to_name, assigned.user_id AS assigned_to,
       creator.name AS created_by_name, creator.user_id AS created_by
     FROM tasks t
     LEFT JOIN users assigned ON t.assigned_to = assigned.user_id
     INNER JOIN users creator ON t.created_by = creator.user_id
     WHERE t.workspace_id = ?
     ORDER BY t.created_at DESC
     LIMIT ?`,
    [workspaceId, MAX_CONTEXT_TASKS]
  );
  return tasks;
};

const formatTasksForPrompt = (tasks, currentUserName) => {
  if (!tasks || tasks.length === 0) return '(No tasks in this workspace yet)';
  const now = new Date();
  return tasks.map(t => {
    const due = t.due_date ? new Date(t.due_date) : null;
    const overdue = due && due < now && t.status !== 'completed' ? ' [OVERDUE]' : '';
    const assignee = t.assigned_to_name ? `→ ${t.assigned_to_name}` : '→ Unassigned';
    const desc = t.description ? ` | Description: "${t.description}"` : '';
    return `[#${t.task_id}] ${t.title}${desc} | ${t.status} | ${t.priority} priority | ${assignee} | Due: ${t.due_date || 'none'}${overdue}`;
  }).join('\n');
};

/**
 * Extract balanced JSON object candidates from raw LLM output (handles prose + markdown fences).
 */
const extractJsonObjects = (text) => {
  const cleaned = text
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<thought>[\s\S]*?<\/thought>/gi, '')
    .replace(/```(?:json)?/gi, '')
    .replace(/```/g, '');

  const candidates = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escape = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (escape) {
      escape = false;
      continue;
    }
    if (ch === '\\' && inString) {
      escape = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (ch === '{') {
      if (depth === 0) start = i;
      depth += 1;
    } else if (ch === '}' && depth > 0) {
      depth -= 1;
      if (depth === 0 && start !== -1) {
        candidates.push(cleaned.slice(start, i + 1));
        start = -1;
      }
    }
  }
  return candidates;
};

const normalizeTaskId = (rawId) => {
  if (rawId === null || rawId === undefined || rawId === '') return null;
  const cleaned = String(rawId).replace(/^#/, '').trim();
  const num = Number(cleaned);
  return Number.isInteger(num) && num > 0 ? num : null;
};

const normalizeTaskStatus = (rawStatus) => {
  if (!rawStatus || typeof rawStatus !== 'string') return undefined;
  const s = rawStatus.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (['completed', 'complete', 'done', 'finished'].includes(s)) return 'completed';
  if (['in_progress', 'doing', 'started', 'working', 'active'].includes(s)) return 'in_progress';
  if (['pending', 'todo', 'open', 'backlog'].includes(s)) return 'pending';
  return undefined;
};

const normalizeTaskPriority = (rawPriority) => {
  if (!rawPriority || typeof rawPriority !== 'string') return undefined;
  const p = rawPriority.trim().toLowerCase();
  if (['high', 'urgent', 'critical', 'p0', 'p1'].includes(p)) return 'high';
  if (['medium', 'normal', 'moderate', 'p2'].includes(p)) return 'medium';
  if (['low', 'minor', 'p3'].includes(p)) return 'low';
  return undefined;
};

const normalizeTaskDueDate = (rawDate) => {
  if (rawDate === null) return null;
  if (!rawDate || typeof rawDate !== 'string') return undefined;
  const trimmed = rawDate.trim();
  if (!trimmed || ['none', 'null', 'n/a'].includes(trimmed.toLowerCase())) return null;
  const isoPrefix = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoPrefix) return isoPrefix[1];
  const parsed = Date.parse(trimmed);
  if (!isNaN(parsed)) return new Date(parsed).toISOString().split('T')[0];
  return undefined;
};

const resolveTaskFromList = (tasks, rawTaskId, rawTitle) => {
  if (!Array.isArray(tasks) || tasks.length === 0) return null;
  const numericId = normalizeTaskId(rawTaskId);
  if (numericId !== null) {
    const byId = tasks.find((t) => Number(t.task_id) === numericId);
    if (byId) return byId;
  }
  if (rawTitle && typeof rawTitle === 'string' && rawTitle.trim()) {
    const q = rawTitle.trim().toLowerCase();
    const exact = tasks.find((t) => (t.title || '').trim().toLowerCase() === q);
    if (exact) return exact;
    const partial = tasks.find(
      (t) =>
        (t.title || '').toLowerCase().includes(q) ||
        q.includes((t.title || '').toLowerCase())
    );
    if (partial) return partial;
  }
  return null;
};

/**
 * Robust parser to extract action block from JSON or tool-call syntax (create, update, delete, schedule_meeting).
 */
const parseActionFromResponse = (rawText, currentUserName = 'User', userId = null, tasks = []) => {
  if (!rawText || typeof rawText !== 'string') return null;

  const normalizeActionObject = (actionData) => {
    if (!actionData || typeof actionData !== 'object') return null;

    const rawType = String(
      actionData.type ||
      (typeof actionData.action === 'string' ? actionData.action : '')
    ).trim().toLowerCase();

    let type = null;
    if (['create', 'add', 'new', 'create_task'].includes(rawType)) type = 'create';
    else if (['update', 'edit', 'modify', 'mark', 'update_task'].includes(rawType)) type = 'update';
    else if (['delete', 'remove', 'del', 'delete_task', 'remove_task'].includes(rawType)) type = 'delete';
    else if (['schedule_meeting', 'meeting', 'create_meeting'].includes(rawType)) type = 'schedule_meeting';

    if (!type && actionData.action === true) {
      type = actionData.meeting_data ? 'schedule_meeting' : (actionData.task_id ? 'update' : 'create');
    }
    if (!type || (!actionData.action && !actionData.type)) return null;

    if (type === 'schedule_meeting') {
      const mData = actionData.meeting_data || {
        title: actionData.title || actionData.topic || 'Meeting',
        scheduled_start_time: actionData.scheduled_start_time || actionData.due_date || null,
        mode: actionData.mode || 'video',
      };
      return {
        action: true,
        type: 'schedule_meeting',
        task_id: null,
        fields: {},
        meeting_data: {
          title: mData.title || 'Team Meeting',
          scheduled_start_time: mData.scheduled_start_time || null,
          mode: mData.mode === 'voice' ? 'voice' : 'video',
        },
        preview:
          actionData.preview ||
          `Schedule meeting '${mData.title || 'Team Meeting'}' for ${mData.scheduled_start_time || 'scheduled time'}`,
      };
    }

    // Merge nested fields with top-level flat fields (handles models that omit nested "fields")
    const src = { ...actionData, ...(actionData.fields || {}) };
    let taskId = normalizeTaskId(src.task_id ?? actionData.task_id);
    const rawTitle = typeof src.title === 'string' ? src.title.trim() : undefined;

    if (type === 'update' || type === 'delete') {
      const matched = resolveTaskFromList(tasks, taskId, rawTitle);
      if (matched) {
        taskId = Number(matched.task_id);
      }
      if (!taskId) return null; // Cannot update/delete an unknown task
    }

    const fields = {};
    if (rawTitle) fields.title = rawTitle;
    if (src.description !== undefined) fields.description = src.description;

    const normPriority = normalizeTaskPriority(src.priority);
    if (normPriority) fields.priority = normPriority;
    else if (type === 'create') fields.priority = 'medium';

    const normStatus = normalizeTaskStatus(src.status);
    if (normStatus) fields.status = normStatus;
    else if (type === 'create') fields.status = 'pending';

    const normDue = normalizeTaskDueDate(src.due_date);
    if (normDue !== undefined) fields.due_date = normDue;

    const assigneeRaw = src.assigned_to_name || src.assignee;
    if (typeof assigneeRaw === 'string' && assigneeRaw.trim()) {
      const trimmedName = assigneeRaw.trim();
      const lowerName = trimmedName.toLowerCase();
      if (lowerName === 'me' || lowerName === 'myself' || lowerName === String(currentUserName).toLowerCase()) {
        fields.assigned_to_name = currentUserName;
        fields._assigned_to_self = true;
        fields._assigned_to_user_id = userId;
      } else if (!['none', 'unassigned', 'null'].includes(lowerName)) {
        fields.assigned_to_name = trimmedName;
      }
    }

    if (type === 'delete' && !fields.title && Array.isArray(tasks)) {
      const matched = tasks.find((t) => Number(t.task_id) === taskId);
      if (matched?.title) fields.title = matched.title;
    }

    const defaultPreview =
      type === 'create'
        ? `Create task '${fields.title || 'New Task'}'${fields.due_date ? ` (due ${fields.due_date})` : ''}`
        : type === 'delete'
        ? `Delete task #${taskId}${fields.title ? ` '${fields.title}'` : ''}`
        : `Update task #${taskId}${fields.title ? ` '${fields.title}'` : ''}`;

    return {
      action: true,
      type,
      task_id: taskId,
      fields,
      preview: actionData.preview || defaultPreview,
    };
  };

  // 1. Try balanced JSON object extraction
  const jsonCandidates = extractJsonObjects(rawText);
  for (const candidate of jsonCandidates) {
    try {
      const parsed = JSON.parse(candidate.replace(/,\s*([}\]])/g, '$1'));
      const normalized = normalizeActionObject(parsed);
      if (normalized) return normalized;
    } catch (_) {}
  }

  // 2. Try tool_call syntax: e.g. [task_create(action='create', title='...', ...)]
  const toolCallRegex = /(?:<\|tool_call_start\|>)?\s*\[?([a-zA-Z0-9_]+)\s*\(([\s\S]*?)\)\]?\s*(?:<\|tool_call_end\|>)?/;
  const toolMatch = rawText.match(toolCallRegex);
  if (toolMatch) {
    const fnName = toolMatch[1].toLowerCase();
    const argsStr = toolMatch[2];

    const kwargs = {};
    const argRegex = /([a-zA-Z0-9_]+)\s*=\s*(?:'([^']*)'|"([^"]*)"|([^,\s\)]+))/g;
    let m;
    while ((m = argRegex.exec(argsStr)) !== null) {
      const key = m[1];
      const val = m[2] !== undefined ? m[2] : (m[3] !== undefined ? m[3] : m[4]);
      kwargs[key] = val;
    }

    if (fnName.includes('meeting') || kwargs.action === 'schedule_meeting') {
      return normalizeActionObject({
        action: true,
        type: 'schedule_meeting',
        meeting_data: {
          title: kwargs.title || kwargs.topic || 'Meeting',
          scheduled_start_time: kwargs.due_date || kwargs.scheduled_start_time || kwargs.start_time || null,
          mode: kwargs.mode || 'video',
        },
      });
    }

    if (fnName.includes('delete') || kwargs.action === 'delete') {
      return normalizeActionObject({
        action: true,
        type: 'delete',
        task_id: kwargs.task_id,
        fields: { title: kwargs.title },
      });
    }

    if (fnName.includes('task') || kwargs.title || kwargs.action) {
      return normalizeActionObject({
        action: true,
        type: kwargs.action || (fnName.includes('update') ? 'update' : 'create'),
        task_id: kwargs.task_id,
        fields: {
          title: kwargs.title || 'New Task',
          description: kwargs.description,
          priority: kwargs.priority,
          status: kwargs.status,
          due_date: kwargs.due_date,
          assigned_to_name: kwargs.assigned_to_name || currentUserName,
        },
      });
    }
  }

  return null;
};

/**
 * POST /api/ai/ask-tasks
 */
const askTaskAI = async (req, res) => {
  try {
    const { question, workspace_id } = req.body;
    const userId = req.user.user_id;
    const userName = req.user.name || req.user.email || 'User';

    if (!question) {
      return res.status(400).json({ success: false, message: 'Question is required' });
    }
    if (!workspace_id) {
      return res.status(400).json({ success: false, message: 'workspace_id is required' });
    }

    if (!getApiKey()) {
      return res.status(500).json({ success: false, message: 'AI API key not configured' });
    }

    const tasks = await fetchTaskContext(workspace_id, userId);
    if (tasks === null) {
      return res.status(403).json({ success: false, message: 'You are not a member of this workspace' });
    }

    const [userRows] = await db.promise().query('SELECT name FROM users WHERE user_id = ?', [userId]);
    const currentUserName = userRows[0]?.name || userName;

    const formattedTasks = formatTasksForPrompt(tasks, currentUserName);

    const knownMembers = Array.from(
      new Set(
        [
          currentUserName,
          ...tasks.map((t) => t.assigned_to_name),
          ...tasks.map((t) => t.created_by_name),
        ].filter(Boolean)
      )
    );

    const nowIso = new Date().toISOString();
    const nowFriendly = new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata", dateStyle: "full", timeStyle: "short" });

    const systemPrompt = `You are an expert AI project, task management, and calendar assistant in Syncora. The current user is "${currentUserName}".
CURRENT DATE & TIME: ${nowFriendly} (${nowIso}).
KNOWN WORKSPACE MEMBERS: ${knownMembers.join(', ')}.

CRITICAL RULES:
1. NEVER output Markdown/ASCII tables (pipes like |---|).
2. For read-only task listings/questions, use concise bullet points with bold titles:
   • **[#60004] db migrate** (High Priority • Pending • Overdue) — Assigned to Pranit Gupta | "migrate to tidb"
3. DO NOT repeat tasks in a separate "Summary" section if you already listed them.
4. CONVERSATIONAL CLARIFICATION:
   - If the user wants to schedule a meeting without a date/time, ask directly: "Sure! What date and time would you like to schedule the meeting for?"
   - If the user asks to update or delete a task that does NOT exist in Workspace Tasks, tell them clearly which matching tasks exist instead of guessing a fake task_id.
5. WRITE ACTIONS (CREATE / UPDATE / DELETE / SCHEDULE):
   Whenever the user asks to create, edit/update, mark status, assign, delete/remove a task, or schedule a meeting, respond ONLY with a single valid JSON object (no markdown fences, no extra prose):
   - Create Task:
     {"action":true,"type":"create","task_id":null,"fields":{"title":"...","description":"...","priority":"low"|"medium"|"high","status":"pending"|"in_progress"|"completed","due_date":"YYYY-MM-DD"|null,"assigned_to_name":"..."},"preview":"Create task '...'"}
   - Update Task (match exact task_id from Workspace Tasks):
     {"action":true,"type":"update","task_id":123,"fields":{"title":"...","priority":"...","status":"...","due_date":"YYYY-MM-DD"|null,"assigned_to_name":"..."},"preview":"Update task #123"}
   - Delete Task (match exact task_id from Workspace Tasks):
     {"action":true,"type":"delete","task_id":123,"fields":{"title":"..."},"preview":"Delete task #123 '...'"}
   - Schedule Meeting:
     {"action":true,"type":"schedule_meeting","meeting_data":{"title":"...","scheduled_start_time":"YYYY-MM-DD HH:mm:ss","mode":"video"|"voice"},"preview":"Schedule meeting '...' for [Date/Time] with Google Calendar sync"}
   (Resolve relative dates like "today", "tomorrow", "kal", "next Monday" using CURRENT DATE & TIME.)
6. Output ONLY the clean final response. Never output internal thoughts or reasoning steps.`;

    const userPrompt = `Workspace Tasks:
${formattedTasks}

User Request: "${question}"`;

    let rawAnswer = '';
    try {
      rawAnswer = await executeLLMCall(systemPrompt, userPrompt, question, { max_tokens: 1024, temperature: 0.1 });
    } catch (err) {
      console.error('LLM Call Error (Task AI):', err.message);
      return res.status(500).json({ success: false, message: 'Failed to communicate with AI provider' });
    }

    // 1. Try to detect an action block (JSON or tool_call) before stripping tags
    const actionData = parseActionFromResponse(rawAnswer, currentUserName, userId, tasks);
    if (actionData) {
      return res.json({
        success: true,
        answer: actionData.preview || 'Action ready for confirmation.',
        action: actionData
      });
    }

    // 2. Strip thinking tags and tool call markers
    let answer = stripThinking(rawAnswer, question);
    if (!answer) {
      // Find the user's pending tasks to offer contextual guidance
      const myPending = tasks.filter(t => t.status === 'pending' && (!t.assigned_to || t.assigned_to === userId));
      if (myPending.length > 0) {
        const topTask = myPending[0];
        answer = `To complete **#${topTask.task_id} (${topTask.title})**:\n1. Review the task requirements: ${topTask.description || 'No description provided'}.\n2. Move the task status to **In Progress**.\n3. Execute the implementation steps and verify your changes.\n4. Mark the task as **Completed** when done.`;
      } else {
        answer = 'You have no urgent pending tasks right now. You can check your completed tasks or create a new one!';
      }
    }

    res.json({ success: true, answer });
  } catch (error) {
    console.error('Error in askTaskAI:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

module.exports = {
  askAI,
  askTaskAI,
  stripThinking,
  parseActionFromResponse,
};