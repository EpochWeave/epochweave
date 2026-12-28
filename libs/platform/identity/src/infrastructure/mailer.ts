import nodemailer from 'nodemailer';

/** A message the platform sends to a person about their own account (resets, sign-in notices). */
export interface AccountMail {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
}

/** The platform's own mail transport, separate from workspace connections (ADR 0027). */
export interface Mailer {
  send(mail: AccountMail): Promise<void>;
}

/** Sends through an SMTP server, e.g. `smtps://user:pass@smtp.example.com:465`. */
export function smtpMailer(url: string, from: string): Mailer {
  const transport = nodemailer.createTransport(url);
  return {
    async send(mail) {
      await transport.sendMail({ from, to: mail.to, subject: mail.subject, text: mail.text });
    },
  };
}

/** Development: no mail server, so the message is written to the log (never in production). */
export function logMailer(log: (line: string, mail: AccountMail) => void): Mailer & { readonly sent: AccountMail[] } {
  const sent: AccountMail[] = [];
  return {
    sent,
    send(mail) {
      sent.push(mail);
      if (sent.length > 50) sent.shift();
      log(`mail to ${mail.to}: ${mail.subject}`, mail);
      return Promise.resolve();
    },
  };
}

/** The email with a password reset link; the link's token is in the fragment, so servers never log it. */
export function passwordResetMail(user: { email: string; displayName: string }, token: string, webUrl: string): AccountMail {
  const link = `${webUrl.replace(/\/$/, '')}/reset-password#token=${encodeURIComponent(token)}`;
  return {
    to: user.email,
    subject: 'Reset your EpochWeave password',
    text: `Hello ${user.displayName},\n\nUse this link within an hour to choose a new password:\n${link}\n\nIf you did not ask for this, ignore this email; your password stays the same.\n`,
  };
}
