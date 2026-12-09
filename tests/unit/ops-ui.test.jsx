import { describe, it, expect } from 'vitest';
import { ForgotPasswordForm } from '../../src/views/PasswordResetView.jsx';
import { render } from './helpers.jsx';
import es from '../../src/i18n/es.js';
import fil from '../../src/i18n/fil.js';

describe('operations screens', () => {
  it('"Forgot password" without email on the server says to ask an admin', () => {
    const html = render(<ForgotPasswordForm initialEmail="ana@example.com" onBack={() => {}} />);
    expect(html).toContain('Ask your WorkDrive admin to reset yours');
    expect(html).not.toContain('Send reset link');
  });

  it('the new screens are translated', () => {
    for (const k of ['Reset your password', 'Send reset link', 'Send test email', 'Monitoring', 'Second copy', 'E-signatures aren’t set up on this server']) {
      expect(es[k], k).toBeTruthy();
      expect(fil[k], k).toBeTruthy();
    }
  });
});
