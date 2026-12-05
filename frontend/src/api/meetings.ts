import client, { publicClient } from './client';

export interface Meeting {
  meeting_id: number;
  meeting_code: string;
  workspace_id?: number;
  workspace_name?: string;
  channel_id?: number | null;
  channel_name?: string | null;
  host_id?: number;
  host_user_id?: number;
  host_name?: string;
  host_email?: string;
  host_avatar?: string | null;
  title: string;
  mode: 'voice' | 'video';
  meeting_type?: 'voice' | 'video';
  status: 'active' | 'ended';
  allow_guests?: boolean;
  is_host?: boolean;
  is_guest?: boolean;
  participant_count?: number;
  participants?: MeetingParticipant[];
  created_at?: string;
  ended_at?: string | null;
}

export interface MeetingParticipant {
  participant_id?: number;
  meeting_id?: number;
  user_id: number | null;
  guest_id?: string | null;
  is_guest?: boolean;
  name?: string;
  user_name?: string;
  email?: string;
  user_avatar?: string | null;
  role: 'host' | 'participant';
  status: 'connected' | 'left' | 'removed';
  is_muted: boolean;
  is_camera_off: boolean;
  joined_at?: string;
}

export interface CreateMeetingPayload {
  workspace_id: number;
  channel_id?: number | null;
  title?: string;
  mode?: 'voice' | 'video';
  meeting_type?: 'voice' | 'video';
  allow_guests?: boolean;
  scheduled_start_time?: string | null;
  scheduled_end_time?: string | null;
  participant_emails?: string[];
}

export interface GuestMeetingSession {
  guest_token: string;
  guest_id: string;
  name: string;
}

export const createMeeting = async (payload: CreateMeetingPayload): Promise<Meeting> => {
  const response = await client.post('/meetings/create', payload);
  return response.data.meeting || response.data.data;
};

export const getActiveMeetingByChannel = async (channelId: number): Promise<Meeting | null> => {
  const response = await client.get(`/meetings/channel/${channelId}/active`);
  return response.data.active_meeting || response.data.meeting || response.data.data || null;
};

export const getMeetingByCode = async (meetingCode: string): Promise<Meeting> => {
  const response = await client.get(`/meetings/code/${meetingCode}`);
  return response.data.meeting || response.data.data;
};

export const getPublicMeetingByCode = async (meetingCode: string): Promise<Meeting> => {
  const response = await publicClient.get(`/meetings/public/${meetingCode}`);
  return response.data.meeting || response.data.data;
};

export const requestGuestMeetingToken = async (
  meetingCode: string,
  name: string
): Promise<{ guest_token: string; guest: { guest_id: string; name: string; is_guest: boolean }; meeting: Meeting }> => {
  const response = await publicClient.post(`/meetings/public/${meetingCode}/guest-token`, { name });
  return response.data;
};

export const updateMeetingGuestAccess = async (
  meetingCode: string,
  allowGuests: boolean
): Promise<{ success: boolean; allow_guests: boolean; message: string }> => {
  const response = await client.patch(`/meetings/${meetingCode}/guest-access`, {
    allow_guests: allowGuests,
  });
  return response.data;
};

export const endMeeting = async (meetingIdOrCode: number | string): Promise<{ success: boolean; message: string }> => {
  const endpoint = typeof meetingIdOrCode === 'number'
    ? `/meetings/${meetingIdOrCode}/end`
    : `/meetings/code/${meetingIdOrCode}/end`;
  const response = await client.post(endpoint);
  return response.data;
};

export const inviteToMeeting = async (
  meetingId: number,
  targetUserIds: number[]
): Promise<{ success: boolean; message: string; invited_user_ids: number[] }> => {
  const response = await client.post(`/meetings/${meetingId}/invite`, {
    target_user_ids: targetUserIds,
  });
  return response.data;
};
