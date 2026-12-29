import { useState } from 'react';
import {
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  Moon,
  Sun,
  User as UserIcon,
} from 'lucide-react';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  mapFirebaseAuthError,
  validateLoginForm,
  validateSignupForm,
  type AuthFieldErrors,
} from '../utils/authValidation';
import { BrandLogo } from './BrandLogo';

const FIREBASE_AUTH_PROVIDERS_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/providers`;

export type AuthMode = 'login' | 'signup';

interface AuthPageProps {
  initialMode?: AuthMode;
  onLogin: (email: string, password: string) => Promise<void>;
  onSignup: (name: string, email: string, password: string) => Promise<void>;
  onGoogleSignIn: () => Promise<void>;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}

const HERO_IMG = '/src/assets/images/hero_trip_planner_1798436523615.jpg';

export function AuthPage({
  initialMode = 'login',
  onLogin,
  onSignup,
  onGoogleSignIn,
  theme,
  onToggleTheme,
}: AuthPageProps) {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<AuthFieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [providerDisabled, setProviderDisabled] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setFieldErrors({});
    setFormError(null);
    setProviderDisabled(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setProviderDisabled(false);

    const errors =
      mode === 'login'
        ? validateLoginForm(email, password)
        : validateSignupForm(name, email, password, confirmPassword);
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    setSubmitting(true);
    try {
      if (mode === 'login') {
        await onLogin(email.trim(), password);
      } else {
        await onSignup(name.trim(), email.trim(), password);
      }
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code || '')
          : '';
      if (code === 'auth/operation-not-allowed') {
        setProviderDisabled(true);
      }
      setFormError(mapFirebaseAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogle = async () => {
    setFormError(null);
    setProviderDisabled(false);
    setGoogleBusy(true);
    try {
      await onGoogleSignIn();
    } catch (err) {
      setFormError(mapFirebaseAuthError(err));
    } finally {
      setGoogleBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F7F7F7] dark:bg-[#101010] text-[#0A0A0A] dark:text-white flex flex-col">
      {/* Top Bar */}
      <header className="max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
        <div className="flex items-center gap-2.5 group">
          <BrandLogo />
        </div>
        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md border border-neutral-300 dark:border-[#2A2A2A] bg-white dark:bg-[#1C1C1C] text-xs font-medium text-neutral-800 dark:text-neutral-200 hover:border-[#FF0000] transition-colors cursor-pointer"
        >
          {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          {theme === 'dark' ? 'Light Mode' : 'Dark Mode'}
        </button>
      </header>

      {/* Main Split Container */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 flex items-center">
        <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          {/* Left Visual Showcase */}
          <div className="hidden lg:flex lg:col-span-6 relative rounded-2xl overflow-hidden border border-neutral-200 dark:border-[#262626] bg-[#141414] min-h-[540px]">
            <img
              src={HERO_IMG}
              alt="Aerial twilight expressway curving toward a glowing city skyline"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/40 to-black/15" />
            <div className="absolute inset-0 p-8 flex flex-col justify-end">
              <h1 className="font-display text-3xl xl:text-4xl font-bold text-white leading-tight">
                Your AI-powered travel planner, synced to your account.
              </h1>
              <p className="mt-3 text-sm text-neutral-200 leading-relaxed max-w-md">
                Chat with the AI travel assistant, explore live Google Maps routes and nearby hotels, check rain alerts, and keep track of every trip plan you make.
              </p>
              <div className="mt-6 pt-5 border-t border-white/15 flex items-center gap-6 text-xs text-neutral-300">
                <div>
                  <p className="font-display text-lg font-bold text-white">Live</p>
                  <p>Maps &amp; Weather</p>
                </div>
                <div>
                  <p className="font-display text-lg font-bold text-white">AI Chat</p>
                  <p>Voice &amp; Text</p>
                </div>
                <div>
                  <p className="font-display text-lg font-bold text-white">Synced</p>
                  <p>Saved Trip History</p>
                </div>
              </div>
            </div>
          </div>

          {/* Right Auth Card */}
          <div className="lg:col-span-6 flex items-center justify-center">
            <div className="w-full max-w-md rounded-2xl border border-neutral-200 dark:border-[#262626] bg-white dark:bg-[#1C1C1C] p-6 sm:p-8 shadow-sm">
              {/* Mode Switch Tabs */}
              <div
                role="tablist"
                aria-label="Authentication mode"
                className="grid grid-cols-2 p-1 rounded-lg bg-neutral-100 dark:bg-[#121212] border border-neutral-200 dark:border-[#2A2A2A]"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'login'}
                  onClick={() => switchMode('login')}
                  className={`py-2 rounded-md text-sm font-semibold transition-colors cursor-pointer ${
                    mode === 'login'
                      ? 'bg-[#FF0000] text-white'
                      : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-950 dark:hover:text-white'
                  }`}
                >
                  Log In
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'signup'}
                  onClick={() => switchMode('signup')}
                  className={`py-2 rounded-md text-sm font-semibold transition-colors cursor-pointer ${
                    mode === 'signup'
                      ? 'bg-[#FF0000] text-white'
                      : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-950 dark:hover:text-white'
                  }`}
                >
                  Sign Up
                </button>
              </div>

              <div className="mt-6">
                <h2 className="font-display text-2xl font-bold tracking-tight text-neutral-950 dark:text-white">
                  {mode === 'login' ? 'Welcome back' : 'Create your account'}
                </h2>
                <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
                  {mode === 'login'
                    ? 'Sign in to access your home planner, AI chat, and saved trips.'
                    : 'Sign up to start planning trips and tracking your total plans.'}
                </p>
              </div>

              {/* Google Sign-In */}
              <button
                type="button"
                onClick={() => void handleGoogle()}
                disabled={googleBusy || submitting}
                className="mt-6 w-full inline-flex items-center justify-center gap-2.5 px-4 py-2.5 rounded-lg border border-neutral-300 dark:border-[#333333] bg-white dark:bg-[#141414] hover:border-[#FF0000] text-sm font-semibold text-neutral-900 dark:text-white transition-colors disabled:opacity-60 cursor-pointer"
              >
                {googleBusy ? (
                  <Loader2 className="w-4 h-4 animate-spin text-[#FF0000]" />
                ) : (
                  <svg viewBox="0 0 24 24" className="w-4 h-4" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.84 14.09a6.97 6.97 0 0 1 0-4.18V7.07H2.18a11 11 0 0 0 0 9.86l3.66-2.84z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                    />
                  </svg>
                )}
                Continue with Google
              </button>

              <div className="my-5 flex items-center gap-3 text-xs text-neutral-500">
                <div className="flex-1 h-px bg-neutral-200 dark:bg-[#2C2C2C]" />
                <span>or with email</span>
                <div className="flex-1 h-px bg-neutral-200 dark:bg-[#2C2C2C]" />
              </div>

              <form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-4">
                {mode === 'signup' && (
                  <div>
                    <label
                      htmlFor="auth-name"
                      className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1.5"
                    >
                      Full Name
                    </label>
                    <div className="relative">
                      <UserIcon className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="auth-name"
                        type="text"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="Enter your name"
                        autoComplete="name"
                        className={`w-full pl-10 pr-4 py-2.5 rounded-lg border text-sm bg-neutral-50 dark:bg-[#121212] text-neutral-950 dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-500 ${
                          fieldErrors.name
                            ? 'border-red-500'
                            : 'border-neutral-300 dark:border-[#303030] focus:border-[#FF0000]'
                        }`}
                      />
                    </div>
                    {fieldErrors.name && (
                      <p className="mt-1 text-xs text-red-600 dark:text-red-400">{fieldErrors.name}</p>
                    )}
                  </div>
                )}

                <div>
                  <label
                    htmlFor="auth-email"
                    className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1.5"
                  >
                    Email Address
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="auth-email"
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      autoComplete="email"
                      className={`w-full pl-10 pr-4 py-2.5 rounded-lg border text-sm bg-neutral-50 dark:bg-[#121212] text-neutral-950 dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-500 ${
                        fieldErrors.email
                          ? 'border-red-500'
                          : 'border-neutral-300 dark:border-[#303030] focus:border-[#FF0000]'
                      }`}
                    />
                  </div>
                  {fieldErrors.email && (
                    <p className="mt-1 text-xs text-red-600 dark:text-red-400">{fieldErrors.email}</p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="auth-password"
                    className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1.5"
                  >
                    Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="auth-password"
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={mode === 'signup' ? 'At least 6 characters' : 'Enter your password'}
                      autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                      className={`w-full pl-10 pr-10 py-2.5 rounded-lg border text-sm bg-neutral-50 dark:bg-[#121212] text-neutral-950 dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-500 ${
                        fieldErrors.password
                          ? 'border-red-500'
                          : 'border-neutral-300 dark:border-[#303030] focus:border-[#FF0000]'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((s) => !s)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700 dark:hover:text-white cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  {fieldErrors.password && (
                    <p className="mt-1 text-xs text-red-600 dark:text-red-400">
                      {fieldErrors.password}
                    </p>
                  )}
                </div>

                {mode === 'signup' && (
                  <div>
                    <label
                      htmlFor="auth-confirm-password"
                      className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1.5"
                    >
                      Confirm Password
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="auth-confirm-password"
                        type={showPassword ? 'text' : 'password'}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Re-enter your password"
                        autoComplete="new-password"
                        className={`w-full pl-10 pr-4 py-2.5 rounded-lg border text-sm bg-neutral-50 dark:bg-[#121212] text-neutral-950 dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-500 ${
                          fieldErrors.confirmPassword
                            ? 'border-red-500'
                            : 'border-neutral-300 dark:border-[#303030] focus:border-[#FF0000]'
                        }`}
                      />
                    </div>
                    {fieldErrors.confirmPassword && (
                      <p className="mt-1 text-xs text-red-600 dark:text-red-400">
                        {fieldErrors.confirmPassword}
                      </p>
                    )}
                  </div>
                )}

                {formError && (
                  <div
                    role="alert"
                    className={`p-3.5 rounded-lg border text-xs leading-relaxed space-y-2.5 ${
                      providerDisabled
                        ? 'border-amber-400/60 dark:border-amber-700/60 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-100'
                        : 'border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-200'
                    }`}
                  >
                    <p>
                      {providerDisabled
                        ? 'Email/Password sign-in is turned off in your Firebase project right now. Use Google Sign-In immediately, or enable Email/Password in Firebase Console → Authentication → Sign-in method.'
                        : formError}
                    </p>
                    {providerDisabled && (
                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        <button
                          type="button"
                          onClick={() => void handleGoogle()}
                          disabled={googleBusy}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-gradient-to-br from-[#FF2A2A] via-[#E60000] to-[#8F0000] text-white font-semibold ring-1 ring-white/25 cursor-pointer disabled:opacity-60"
                        >
                          Continue with Google
                        </button>
                        <a
                          href={FIREBASE_AUTH_PROVIDERS_URL}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-amber-500/50 dark:border-amber-500/40 hover:bg-amber-500/10 font-semibold"
                        >
                          Open Firebase Console
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    )}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting || googleBusy}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-br from-[#FF2A2A] via-[#E60000] to-[#8F0000] text-white text-sm font-semibold ring-1 ring-white/25 shadow-[0_6px_18px_-4px_rgba(255,0,0,0.6)] transition-all duration-200 hover:scale-[1.02] hover:shadow-[0_8px_22px_-3px_rgba(255,0,0,0.75)] active:scale-[0.98] disabled:opacity-60 disabled:hover:scale-100 cursor-pointer"
                >
                  {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  {mode === 'login' ? 'Log In' : 'Create Account'}
                </button>
              </form>

              <p className="mt-5 text-center text-xs text-neutral-600 dark:text-neutral-400">
                {mode === 'login' ? (
                  <>
                    New to YatraSaathi?{' '}
                    <button
                      type="button"
                      onClick={() => switchMode('signup')}
                      className="font-semibold text-[#DC0000] dark:text-[#FF4A4A] hover:underline cursor-pointer"
                    >
                      Create an account
                    </button>
                  </>
                ) : (
                  <>
                    Already have an account?{' '}
                    <button
                      type="button"
                      onClick={() => switchMode('login')}
                      className="font-semibold text-[#DC0000] dark:text-[#FF4A4A] hover:underline cursor-pointer"
                    >
                      Log in
                    </button>
                  </>
                )}
              </p>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
