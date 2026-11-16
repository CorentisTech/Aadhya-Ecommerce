/**
 * mfa.ts — Multi-Factor Authentication (MFA / TOTP) Security Utilities
 * 
 * Provides assurance level verification for Administrator and Super Administrator portals.
 * Integrates with Supabase Auth TOTP factors.
 */

import { User } from '@supabase/supabase-js';

export type MfaAssuranceLevel = 'aal1' | 'aal2';

export interface MfaVerificationResult {
  mfaEnrolled: boolean;
  currentLevel: MfaAssuranceLevel;
  requiredLevel: MfaAssuranceLevel;
  compliant: boolean;
  error?: string;
}

/**
 * Verify whether an administrative session satisfies the required MFA assurance level.
 * 
 * In production mode:
 * - super_admin requires aal2 (Password + TOTP Factor)
 * - admin requires aal2 when ENFORCE_ADMIN_MFA is enabled
 * - editor / support can operate under aal1 or aal2
 */
export function verifyAdminMfaAssurance(
  user: User,
  role: string,
  sessionAal?: string
): MfaVerificationResult {
  const isSuperAdmin = role === 'super_admin';
  const enforceMfa = process.env.ENFORCE_ADMIN_MFA === 'true' || isSuperAdmin;

  // Supabase stores enrolled factors in user.factors
  const factors = (user as any).factors || [];
  const verifiedFactors = factors.filter((f: any) => f.status === 'verified');
  const mfaEnrolled = verifiedFactors.length > 0;

  const currentLevel: MfaAssuranceLevel = sessionAal === 'aal2' ? 'aal2' : 'aal1';

  // If mandatory MFA is enforced (super_admin or ENFORCE_ADMIN_MFA=true):
  if (enforceMfa) {
    if (!mfaEnrolled) {
      return {
        mfaEnrolled: false,
        currentLevel,
        requiredLevel: 'aal2',
        compliant: false,
        error: 'Multi-Factor Authentication enrollment required: Please enroll a TOTP authenticator application before accessing administrative controls.'
      };
    }

    if (currentLevel !== 'aal2') {
      return {
        mfaEnrolled: true,
        currentLevel,
        requiredLevel: 'aal2',
        compliant: false,
        error: 'Multi-Factor Authentication required: Please verify your TOTP authenticator code.'
      };
    }

    return {
      mfaEnrolled: true,
      currentLevel: 'aal2',
      requiredLevel: 'aal2',
      compliant: true
    };
  }

  // If voluntary MFA is enrolled on account:
  if (mfaEnrolled && currentLevel !== 'aal2') {
    return {
      mfaEnrolled: true,
      currentLevel,
      requiredLevel: 'aal2',
      compliant: false,
      error: 'Multi-Factor Authentication verification required.'
    };
  }

  return {
    mfaEnrolled,
    currentLevel,
    requiredLevel: 'aal1',
    compliant: true
  };
}
