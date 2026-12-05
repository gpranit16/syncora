import React, { useState } from 'react';
import { useNavigate, Link, useSearchParams } from 'react-router-dom';
import { Zap, Eye, EyeOff, AlertCircle, ArrowRight, Video } from 'lucide-react';
import { loginApi } from '../api/auth';
import { useAuth } from '../context/AuthContext';
import './Auth.css';

const extractMeetingCode = (rawInput: string): string => {
  const trimmed = rawInput.trim();
  if (!trimmed) return '';
  const urlMatch = trimmed.match(/\/meet\/([a-z0-9-]+)/i);
  if (urlMatch && urlMatch[1]) return urlMatch[1];
  return trimmed.replace(/^#/, '').split(/[/?#]/)[0].trim();
};

const LoginPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [meetingCodeInput, setMeetingCodeInput] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      setError('Email and password are required');
      return;
    }
    setError('');
    setLoading(true);
    try {
      const { data } = await loginApi({ email: cleanEmail, password });
      if (data.success && data.token && data.user) {
        login(data.user, data.token);
        const redirectParam = searchParams.get('redirect');
        const safeRedirect = redirectParam && redirectParam.startsWith('/') && !redirectParam.startsWith('//')
          ? redirectParam
          : '/';
        navigate(safeRedirect);
      } else {
        setError(data.message || 'Login failed');
      }
    } catch (err: any) {
      setError(err.response?.data?.message || 'Invalid email or password. Please check your credentials.');
    } finally {
      setLoading(false);
    }
  };

  const handleGuestCodeJoin = (e: React.FormEvent) => {
    e.preventDefault();
    const code = extractMeetingCode(meetingCodeInput);
    if (!code) return;
    navigate(`/meet/${code}`);
  };

  return (
    <div className="auth-page">
      <div className="auth-card-container">
        {/* Brand */}
        <div className="auth-brand">
          <div className="auth-logo-icon">
            <Zap size={20} />
          </div>
          <span className="auth-brand-name">Syncora</span>
        </div>

        {/* Card */}
        <div className="auth-card">
          <div className="auth-header">
            <h1>Sign in to your account</h1>
            <p>Enter your work email and password to continue.</p>
          </div>

          {error && (
            <div className="auth-error-banner">
              <AlertCircle size={16} style={{ flexShrink: 0 }} />
              <span>{error}</span>
            </div>
          )}

          <form className="auth-form" onSubmit={handleSubmit}>
            <div className="auth-field">
              <label htmlFor="login-email">Work email</label>
              <div className="auth-input-wrapper">
                <input
                  id="login-email"
                  type="email"
                  placeholder="name@company.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoComplete="email"
                  required
                />
              </div>
            </div>

            <div className="auth-field">
              <label htmlFor="login-password">Password</label>
              <div className="auth-input-wrapper">
                <input
                  id="login-password"
                  type={showPass ? 'text' : 'password'}
                  placeholder="Enter your password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                />
                <button
                  type="button"
                  className="auth-toggle-pass"
                  onClick={() => setShowPass(!showPass)}
                  tabIndex={-1}
                  aria-label={showPass ? 'Hide password' : 'Show password'}
                >
                  {showPass ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              className="auth-submit-btn"
              disabled={loading}
            >
              {loading ? (
                <span>Signing in...</span>
              ) : (
                <>
                  <span>Sign In</span>
                  <ArrowRight size={15} />
                </>
              )}
            </button>
          </form>

          <p className="auth-footer-text">
            Don't have an account?
            <Link to="/register">Create an account</Link>
          </p>

          <div className="auth-guest-join-divider">
            <span>or join a meeting without an account</span>
          </div>

          <form className="auth-guest-join-form" onSubmit={handleGuestCodeJoin}>
            <div className="auth-guest-input-wrap">
              <Video size={15} className="auth-guest-icon" />
              <input
                type="text"
                placeholder="Enter meeting code (e.g. abc-def-ghi) or link"
                value={meetingCodeInput}
                onChange={(e) => setMeetingCodeInput(e.target.value)}
                aria-label="Meeting code or invite link"
              />
            </div>
            <button
              type="submit"
              className="auth-guest-join-btn"
              disabled={!extractMeetingCode(meetingCodeInput)}
            >
              Join
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};

export default LoginPage;
