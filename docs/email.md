# Email

The portal can send email through [Resend](https://resend.com) or any SMTP server. Without it everything else still works, and administrators reset passwords by hand.

## What it sends

| Email | To |
|---|---|
| Every portal notification: leave requests and decisions, payslip ready or paid, onboarding, failed backup | The same people who see it under the bell |
| Link to choose a new password (works once, for 1 hour) | Anyone who uses "Forgot your password?" |
| Invitation to choose a first password (works once, for 7 days) | A person whose login was just created |
| Password changed, or sign-in email changed | The account's owner; a changed email is reported to the old address |

Emails never contain salary amounts, payslips or passwords. A leave decision includes the reviewer's note.

## Settings

Set these on the server. In Coolify, use **Environment Variables**, make them available at runtime only, then redeploy. On a plain server, add them to `.env` and restart.

| Variable | Value |
|---|---|
| `MAIL_FROM` | Sender, such as `Chakraborty Enterprise <portal@example.com>` |
| `APP_URL` | The portal's address, such as `https://portal.example.com`. Links in emails use it |

Then choose one provider. If both are set, Resend is used.

**Resend**

1. In Resend, add your domain and create the DNS records it shows. Wait until the domain is **Verified**. `MAIL_FROM` must use that domain.
2. Create an API key that may only send email.
3. Set `RESEND_API_KEY`.

**SMTP**

| Variable | Value |
|---|---|
| `SMTP_HOST` | Your mail provider's SMTP server |
| `SMTP_PORT` | `587` (default) or `465` |
| `SMTP_USER`, `SMTP_PASS` | The mailbox login. Gmail and some others need an app password |

The password is only sent over an encrypted connection. Many cloud providers block SMTP ports; if sending times out, use Resend.

Keep the API key and SMTP password secret. Never put them on GitHub.

## Check it

Sign in as a company owner and open **Portal users**. The **Email** panel shows whether email is on, the sender, and the last failure. Select **Send test email**.

| What you see | What to do |
|---|---|
| Email is **Off** | The panel names the missing setting. If it names none, no provider is set |
| "domain is not verified" | Finish the DNS records in Resend, or correct `MAIL_FROM` |
| Sign-in or authentication error | Check the API key, or the SMTP user and password |
| Timeout | The SMTP port is blocked. Try `465`, or use Resend |
| Sent, but not in the inbox | Look in spam, and check that the domain's SPF and DKIM records are set |

## Good to know

- Emails wait in memory and are tried three times. A message that is still waiting when the portal stops for more than 5 seconds is lost. The notification in the portal stays.
- Whoever receives a login's email can reset its password. So only an administrator can change the sign-in email of HR and administrator accounts, and links already sent stop working when an email changes.
