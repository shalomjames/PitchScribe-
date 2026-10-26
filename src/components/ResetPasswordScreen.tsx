import React, { useState } from 'react';
import { Eye, EyeOff, Loader2, Lock, AlertCircle, CheckCircle2 } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { BRAND } from '../config/brand';

export interface ResetPasswordScreenProps {
  onSuccess: () => void;
}

export const ResetPasswordScreen: React.FC<ResetPasswordScreenProps> = ({ onSuccess }) => {
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    if (!newPassword) {
      setErrorMessage('Please enter a new password.');
      return;
    }

    if (newPassword.length < 8) {
      setErrorMessage('Password must be at least 8 characters long.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setErrorMessage('Passwords do not match. Please re-enter.');
      return;
    }

    setIsLoading(true);

    try {
      const { error } = await supabase.auth.updateUser({
        password: newPassword,
      });

      if (error) {
        const msg = error.message.toLowerCase();
        if (msg.includes('different from the old password') || msg.includes('same password')) {
          setErrorMessage('Please choose a password that is different from your previous one.');
        } else if (msg.includes('rate limit') || msg.includes('too many')) {
          setErrorMessage('Too many attempts. Please wait a moment and try again.');
        } else {
          setErrorMessage(error.message || 'Failed to update password. Please try again.');
        }
      } else {
        setSuccessMessage('Password updated! You can now sign in.');
        // Sign out any recovery session so the user signs in cleanly with the new password
        await supabase.auth.signOut().catch(() => {});
        // Automatically redirect to login after a brief pause
        setTimeout(() => {
          onSuccess();
        }, 2200);
      }
    } catch {
      setErrorMessage('Unable to update password. Please check your connection and try again.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col items-center justify-center p-4 sm:p-6 bg-[#09090b] text-[#ede8df] selection:bg-[#c5a059]/20 selection:text-[#f4f0e6]">
      <div className="w-full max-w-md flex flex-col gap-6">
        {/* Brand header */}
        <div className="flex flex-col items-center text-center gap-1.5">
          <div className="flex items-baseline gap-2">
            <span className="font-editorial text-3xl sm:text-4xl tracking-wide text-[#f5f2ec] italic select-none">
              {BRAND.appName}
            </span>
            <span className="text-[10px] font-sans tracking-widest uppercase text-[#c5a059] border border-[#c5a059]/30 px-1.5 py-0.5 rounded bg-[#c5a059]/10">
              Studio
            </span>
          </div>
          <p className="text-xs sm:text-sm text-[#8f8a80] font-sans mt-1">
            Choose a new password for your account
          </p>
        </div>

        {/* Card */}
        <div className="bg-[#0e0e12] border border-white/[0.08] rounded-2xl p-6 sm:p-8 shadow-2xl flex flex-col gap-5">
          {errorMessage && (
            <div className="flex items-start gap-2.5 p-3 rounded-lg bg-red-950/30 border border-red-500/30 text-red-200 text-xs font-sans leading-relaxed">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
          )}

          {successMessage ? (
            <div className="flex flex-col items-center text-center gap-4 py-4">
              <div className="w-12 h-12 rounded-full bg-[#c5a059]/10 border border-[#c5a059]/30 flex items-center justify-center text-[#c5a059]">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <div className="flex flex-col gap-1">
                <h3 className="font-editorial text-xl text-[#f5f2ec] font-normal">
                  Password Updated
                </h3>
                <p className="text-xs font-sans text-[#a8a398] leading-relaxed">
                  {successMessage}
                </p>
              </div>
              <button
                type="button"
                onClick={onSuccess}
                className="mt-2 w-full min-h-[44px] flex items-center justify-center px-4 py-2.5 rounded-lg font-sans font-medium text-sm text-[#0c0c0e] bg-gradient-to-r from-[#d8ba7f] to-[#c5a059] hover:brightness-110 active:scale-[0.99] cursor-pointer transition-all shadow-md shadow-[#c5a059]/10"
              >
                Sign In Now
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="flex flex-col gap-4">
              {/* New Password */}
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-sans font-medium text-[#c9c4b9]">
                    New Password
                  </label>
                  <span className="text-[11px] text-[#787369] font-sans">
                    At least 8 characters
                  </span>
                </div>
                <div className="relative flex items-center">
                  <Lock className="absolute left-3 w-4 h-4 text-[#787369] pointer-events-none" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="••••••••"
                    autoComplete="new-password"
                    required
                    className="w-full min-h-[44px] pl-10 pr-11 py-2 bg-[#121217] border border-white/[0.08] focus:border-[#c5a059]/60 focus:ring-1 focus:ring-[#c5a059]/40 rounded-lg text-sm text-[#ede8df] placeholder-[#5c5850] outline-none transition-all"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-1 w-9 h-9 flex items-center justify-center text-[#787369] hover:text-[#c9c4b9] transition-colors cursor-pointer rounded-md focus:outline-none"
                  >
                    {showPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              {/* Confirm Password */}
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-sans font-medium text-[#c9c4b9]">
                  Confirm New Password
                </label>
                <div className="relative flex items-center">
                  <Lock className="absolute left-3 w-4 h-4 text-[#787369] pointer-events-none" />
                  <input
                    type={showConfirmPassword ? 'text' : 'password'}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="••••••••"
                    autoComplete="new-password"
                    required
                    className="w-full min-h-[44px] pl-10 pr-11 py-2 bg-[#121217] border border-white/[0.08] focus:border-[#c5a059]/60 focus:ring-1 focus:ring-[#c5a059]/40 rounded-lg text-sm text-[#ede8df] placeholder-[#5c5850] outline-none transition-all"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                    aria-label={showConfirmPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-1 w-9 h-9 flex items-center justify-center text-[#787369] hover:text-[#c9c4b9] transition-colors cursor-pointer rounded-md focus:outline-none"
                  >
                    {showConfirmPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              {/* Submit button */}
              <button
                type="submit"
                disabled={isLoading}
                className="mt-2 w-full min-h-[44px] flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg font-sans font-medium text-sm text-[#0c0c0e] bg-gradient-to-r from-[#d8ba7f] to-[#c5a059] hover:brightness-110 active:scale-[0.99] disabled:opacity-50 disabled:pointer-events-none cursor-pointer transition-all shadow-md shadow-[#c5a059]/10"
              >
                {isLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-[#0c0c0e]" />
                    <span>Updating password…</span>
                  </>
                ) : (
                  <span>Update Password</span>
                )}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
