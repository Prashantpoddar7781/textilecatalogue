import React, { useEffect, useRef, useState } from 'react';
import { X, Mail, Lock, User, LogIn, KeyRound } from 'lucide-react';
import { adminApi, authApi } from '../services/api';
import { AdminDashboard } from './AdminDashboard';
import {
  clearRememberedCredentials,
  getRememberedCredentials,
  setAuthSession,
  setRememberedCredentials
} from '../services/authSession';

interface Props {
  onClose: () => void;
  onSuccess: (token: string, user: any) => void;
}

type AuthMode = 'login' | 'signup' | 'otp-login' | 'forgot' | 'reset';

export const LoginDialog: React.FC<Props> = ({ onClose, onSuccess }) => {
  const [authMode, setAuthMode] = useState<AuthMode>('login');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [adminStep, setAdminStep] = useState<null | 'ask' | 'pin' | 'open'>(null);
  const [adminPin, setAdminPin] = useState('');
  const [adminPinError, setAdminPinError] = useState('');
  const [checkingPin, setCheckingPin] = useState(false);
  const loginTaps = useRef({ count: 0, at: 0 });
  const [rememberPassword, setRememberPassword] = useState(true);
  const [formData, setFormData] = useState({
    email: '',
    password: '',
    newPassword: '',
    name: '',
    firmName: '',
    otp: ''
  });

  useEffect(() => {
    const remembered = getRememberedCredentials();
    if (!remembered) return;
    setFormData(prev => ({
      ...prev,
      email: remembered.email,
      password: remembered.password
    }));
    setRememberPassword(true);
  }, []);

  const title = authMode === 'signup'
    ? 'Create Account'
    : authMode === 'otp-login'
      ? 'Login with OTP'
      : authMode === 'forgot' || authMode === 'reset'
        ? 'Reset Password'
        : 'Login';

  const normalizedEmail = () => formData.email.trim().toLowerCase();

  const persistLogin = (token: string, user: any, passwordForRemember?: string) => {
    setAuthSession(token, user);
    if (rememberPassword && passwordForRemember) {
      setRememberedCredentials(normalizedEmail(), passwordForRemember);
    } else if (!rememberPassword) {
      clearRememberedCredentials();
    }
    onSuccess(token, user);
    onClose();
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setLoading(true);

    try {
      const email = normalizedEmail();
      if (authMode === 'login') {
        const { token, user } = await authApi.login(email, formData.password);
        persistLogin(token, user, formData.password);
      } else if (authMode === 'signup') {
        const { token, user } = await authApi.register(
          email,
          formData.password,
          formData.name,
          formData.firmName
        );
        persistLogin(token, user, formData.password);
      }
    } catch (err: any) {
      setError(err.message || 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setLoading(true);

    try {
      const purpose = authMode === 'forgot' ? 'reset' : 'login';
      await authApi.requestOtp(normalizedEmail(), purpose);
      setNotice('OTP sent to your email. Check Inbox and Spam/Promotions.');
    } catch (err: any) {
      setError(err.message || 'Could not send OTP');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async () => {
    setError('');
    setNotice('');
    setLoading(true);

    try {
      const purpose = authMode === 'forgot' ? 'reset' : 'login';
      const result = await authApi.verifyOtp(normalizedEmail(), purpose, formData.otp.trim());
      if (purpose === 'reset') {
        if (!result.resetToken) throw new Error('Reset token missing');
        setResetToken(result.resetToken);
        setAuthMode('reset');
        setNotice('OTP verified. Enter a new password.');
      } else {
        if (!result.token || !result.user) throw new Error('Login response missing');
        persistLogin(result.token, result.user);
      }
    } catch (err: any) {
      setError(err.message || 'Invalid OTP');
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setLoading(true);

    try {
      await authApi.resetPassword(resetToken, formData.newPassword);
      setNotice('Password updated. Please login with your new password.');
      setAuthMode('login');
      setFormData(prev => ({ ...prev, password: '', newPassword: '', otp: '' }));
      clearRememberedCredentials();
    } catch (err: any) {
      setError(err.message || 'Could not reset password');
    } finally {
      setLoading(false);
    }
  };

  const handleLoginTitleTap = () => {
    const now = Date.now();
    if (now - loginTaps.current.at > 2000) loginTaps.current.count = 0;
    loginTaps.current.at = now;
    loginTaps.current.count += 1;
    if (loginTaps.current.count >= 3) {
      loginTaps.current.count = 0;
      setAdminPin('');
      setAdminPinError('');
      setAdminStep('ask');
    }
  };

  const handleCloseOrBackToLogin = () => {
    if (authMode === 'login') {
      onClose();
      return;
    }
    setAuthMode('login');
    setError('');
    setNotice('');
    setResetToken('');
    setFormData(prev => ({ ...prev, otp: '', newPassword: '' }));
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
      <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl overflow-hidden">
        <div className="px-6 py-4 border-b flex items-center justify-between">
          <h2
            className="text-xl font-bold text-gray-900 select-none"
            onClick={title === 'Login' ? handleLoginTitleTap : undefined}
          >
            {title}
          </h2>
          <button onClick={handleCloseOrBackToLogin} className="p-2 hover:bg-gray-100 rounded-full transition-colors">
            <X className="w-5 h-5 text-gray-500" />
          </button>
        </div>

        <form onSubmit={authMode === 'reset' ? handleResetPassword : authMode === 'otp-login' || authMode === 'forgot' ? handleRequestOtp : handlePasswordSubmit} className="p-6 space-y-4">
          {error && (
            <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl text-sm">
              {error}
            </div>
          )}
          {notice && (
            <div className="bg-green-50 border border-green-200 text-green-700 px-4 py-3 rounded-xl text-sm">
              {notice}
            </div>
          )}

          {authMode === 'signup' && (
            <>
              <div className="space-y-1">
                <label className="text-sm font-semibold text-gray-700">Name</label>
                <div className="relative">
                  <User className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                  <input
                    type="text"
                    className="w-full pl-9 pr-4 py-3 bg-gray-50 border border-gray-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
                    placeholder="Your name"
                    value={formData.name}
                    onChange={e => setFormData({...formData, name: e.target.value})}
                  />
                </div>
              </div>
              <div className="space-y-1">
                <label className="text-sm font-semibold text-gray-700">Firm Name</label>
                <div className="relative">
                  <User className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                  <input
                    type="text"
                    className="w-full pl-9 pr-4 py-3 bg-gray-50 border border-gray-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
                    placeholder="Your firm/business name"
                    value={formData.firmName}
                    onChange={e => setFormData({...formData, firmName: e.target.value})}
                  />
                </div>
              </div>
            </>
          )}

          {(authMode === 'login' || authMode === 'signup' || authMode === 'otp-login' || authMode === 'forgot') && (
            <div className="space-y-1">
              <label className="text-sm font-semibold text-gray-700">Email</label>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                <input
                  required
                  type="email"
                  name="username"
                  autoComplete="username"
                  className="w-full pl-9 pr-4 py-3 bg-gray-50 border border-gray-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
                  placeholder="your@email.com"
                  value={formData.email}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  inputMode="email"
                  onChange={e => setFormData({ ...formData, email: e.target.value.replace(/\s+/g, '') })}
                />
              </div>
            </div>
          )}

          {(authMode === 'login' || authMode === 'signup') && (
            <div className="space-y-1">
              <label className="text-sm font-semibold text-gray-700">Password</label>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                <input
                  required
                  type="password"
                  name="password"
                  autoComplete={authMode === 'login' ? 'current-password' : 'new-password'}
                  minLength={6}
                  className="w-full pl-9 pr-4 py-3 bg-gray-50 border border-gray-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
                  placeholder="••••••••"
                  value={formData.password}
                  onChange={e => setFormData({...formData, password: e.target.value})}
                />
              </div>
            </div>
          )}

          {authMode === 'login' && (
            <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer select-none">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-gray-300 text-indigo-600 focus:ring-indigo-500"
                checked={rememberPassword}
                onChange={(e) => setRememberPassword(e.target.checked)}
              />
              Save password on this phone
            </label>
          )}

          {(authMode === 'otp-login' || authMode === 'forgot') && (
            <>
              <div className="space-y-1">
                <label className="text-sm font-semibold text-gray-700">OTP</label>
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <KeyRound className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                    <input
                      type="text"
                      inputMode="numeric"
                      className="w-full pl-9 pr-4 py-3 bg-gray-50 border border-gray-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
                      placeholder="Enter OTP"
                      value={formData.otp}
                      onChange={e => setFormData({...formData, otp: e.target.value})}
                    />
                  </div>
                  <button
                    type="button"
                    disabled={loading || !formData.email || !formData.otp}
                    onClick={() => void handleVerifyOtp()}
                    className="px-4 py-3 rounded-xl bg-gray-900 text-white font-semibold disabled:opacity-50"
                  >
                    Verify
                  </button>
                </div>
              </div>
            </>
          )}

          {authMode === 'reset' && (
            <div className="space-y-1">
              <label className="text-sm font-semibold text-gray-700">New Password</label>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                <input
                  required
                  type="password"
                  minLength={6}
                  className="w-full pl-9 pr-4 py-3 bg-gray-50 border border-gray-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
                  placeholder="New password"
                  value={formData.newPassword}
                  onChange={e => setFormData({...formData, newPassword: e.target.value})}
                />
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full bg-indigo-600 hover:bg-indigo-700 text-white py-3 rounded-xl font-bold shadow-lg transition-all disabled:opacity-50 flex items-center justify-center gap-2"
          >
            {loading ? (
              'Connecting to server…'
            ) : (
              <>
                <LogIn className="w-5 h-5" />
                {authMode === 'signup'
                  ? 'Create Account'
                  : authMode === 'otp-login' || authMode === 'forgot'
                    ? 'Send OTP'
                    : authMode === 'reset'
                      ? 'Update Password'
                      : 'Login'}
              </>
            )}
          </button>

          <div className="space-y-2 text-center">
            {authMode === 'login' && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('otp-login');
                    setError('');
                    setNotice('');
                  }}
                  className="w-full text-sm text-indigo-600 hover:text-indigo-700 transition-colors"
                >
                  Login with OTP
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('forgot');
                    setError('');
                    setNotice('');
                  }}
                  className="w-full text-sm text-gray-600 hover:text-indigo-600 transition-colors"
                >
                  Forgot password?
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => {
                setAuthMode(authMode === 'signup' ? 'login' : 'signup');
                setError('');
                setNotice('');
              }}
              className="w-full text-sm text-gray-600 hover:text-indigo-600 transition-colors"
            >
              {authMode === 'signup' ? 'Already have an account? Login' : "Don't have an account? Sign up"}
            </button>
            {authMode !== 'login' && authMode !== 'signup' && (
              <button
                type="button"
                onClick={() => {
                  setAuthMode('login');
                  setError('');
                  setNotice('');
                }}
                className="w-full text-sm text-gray-600 hover:text-indigo-600 transition-colors"
              >
                Back to password login
              </button>
            )}
          </div>
        </form>
        <p className="mt-4 text-center">
          <a href="/contact-us.html" className="text-xs font-semibold text-gray-500 hover:text-indigo-600">
            Need help? Contact us
          </a>
        </p>
      </div>
      {adminStep === 'ask' && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/50">
          <div className="bg-white w-full max-w-sm rounded-2xl shadow-2xl p-6">
            <h3 className="text-lg font-bold text-gray-900">Open admin dashboard?</h3>
            <div className="mt-5 flex gap-2">
              <button
                type="button"
                onClick={() => setAdminStep(null)}
                className="flex-1 py-3 rounded-xl border border-gray-200 font-semibold text-gray-700"
              >
                No
              </button>
              <button
                type="button"
                onClick={() => {
                  setAdminPin('');
                  setAdminPinError('');
                  setAdminStep('pin');
                }}
                className="flex-1 py-3 rounded-xl bg-indigo-600 text-white font-semibold"
              >
                Yes
              </button>
            </div>
          </div>
        </div>
      )}
      {adminStep === 'pin' && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/50">
          <form
            className="bg-white w-full max-w-sm rounded-2xl shadow-2xl p-6"
            onSubmit={async event => {
              event.preventDefault();
              event.stopPropagation();
              if (!adminPin.trim()) {
                setAdminPinError('Enter the PIN');
                return;
              }
              setCheckingPin(true);
              setAdminPinError('');
              try {
                await adminApi.users(adminPin.trim());
                setAdminStep('open');
              } catch (err: any) {
                setAdminPinError(err.message || 'Wrong PIN');
              } finally {
                setCheckingPin(false);
              }
            }}
          >
            <h3 className="text-lg font-bold text-gray-900">Enter PIN</h3>
            <input
              autoFocus
              inputMode="numeric"
              autoComplete="off"
              type="password"
              value={adminPin}
              onChange={event => {
                setAdminPin(event.target.value.replace(/\D/g, '').slice(0, 8));
                setAdminPinError('');
              }}
              className="mt-4 w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl tracking-[0.4em] text-center text-lg outline-none focus:ring-2 focus:ring-indigo-500"
            />
            {adminPinError && <p className="mt-2 text-sm text-red-700">{adminPinError}</p>}
            <div className="mt-5 flex gap-2">
              <button
                type="button"
                onClick={() => setAdminStep(null)}
                className="flex-1 py-3 rounded-xl border border-gray-200 font-semibold text-gray-700"
              >
                Cancel
              </button>
              <button type="submit" disabled={checkingPin} className="flex-1 py-3 rounded-xl bg-indigo-600 text-white font-semibold disabled:opacity-50">
                {checkingPin ? 'Checking…' : 'Open'}
              </button>
            </div>
          </form>
        </div>
      )}
      {adminStep === 'open' && (
        <AdminDashboard pin={adminPin} onClose={() => setAdminStep(null)} />
      )}
    </div>
  );
};
