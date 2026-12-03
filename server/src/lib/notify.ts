import { Notification, User } from '../models/index.js';

export interface NotifyInput {
  orgId: any;
  userId: any;
  type: string;
  title: string;
  body?: string;
  link?: string;
  email?: boolean;
}

/**
 * Creates an in-app notification. Email delivery is simulated (logged + stored)
 * so the demo runs without an SMTP server; replace sendEmail with nodemailer later.
 */
export async function notify(n: NotifyInput) {
  if (!n.userId) return;
  const { email, ...rest } = n;
  await Notification.create({ ...rest, channel: 'in_app' });
  if (email) {
    const user = await User.findById(n.userId).lean();
    if (user) sendEmail(user.email, n.title, n.body || '');
    await Notification.create({ ...rest, channel: 'email', read: true });
  }
}

function sendEmail(to: string, subject: string, body: string) {
  console.log(`[email] to=${to} subject="${subject}"${body ? ` body="${body.slice(0, 120)}"` : ''}`);
}
