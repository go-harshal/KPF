# Management MFA recovery runbook

Status: draft for the owner, written 2026-12-08 from what is built (D-0092, D-0098). It describes the steps that exist today. Anything marked **suggested** is my recommendation, not an owner ruling. Nothing here has been rehearsed against a production system, because none exists yet.

Who this is for: the Super Admin (the custodian the owner named on 2026-12-08) and whoever holds access to the production database.

## What "two-step verification" is here

Super Admin, General Manager (and any management user whose account is flagged for it) sign in with the password and then a 6-digit code from an authenticator app. When the app is first set up the person is shown **ten recovery codes, once**. Each recovery code works one time, in place of the 6-digit code, at sign-in. The server keeps only a scrambled form of each code; nobody, including the Super Admin, can read them back.

## Pick your case

| Who lost what                                                                | What works                                                                                                           |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Someone other than the Super Admin lost the phone but kept the recovery code | Sign in with a recovery code (use it in place of the 6-digit code). It works once. Then ask for a reset (case 2).    |
| Someone other than the Super Admin lost the phone and the codes              | Case 2: the Super Admin resets them in the web application.                                                          |
| The Super Admin lost the phone (with or without the codes)                   | Case 3: the operator script. The web application refuses a Super Admin resetting their own authenticator, on purpose. |
| Anyone forgot the **password**                                               | Not covered: see "Not built yet".                                                                                    |

A recovery code only lets a person **sign in**. It does not let them set up a new authenticator: while an authenticator is active, "set up" answers 409 (already set up). A person who wants a new phone therefore needs a reset even if they still hold codes.

## Case 2: the Super Admin resets another management user

1. Check that the request really comes from that person. **Suggested:** call them on the number you already hold for them; do not rely on the message that asked for the reset.
2. Sign in as Super Admin. Resetting is a critical action, so the server asks you to prove yourself again with a fresh 6-digit code if you have not done so in the last 15 minutes (the default window; it is a setting).
3. Open the person's account and choose the reset (the operation is `POST /admin/users/{id}/mfa/reset`; there is no screen for it yet because the management web screens are not built, so today it is an API call). Give a reason of 3 to 500 characters. The request must carry an `Idempotency-Key` header.
4. What the server does, in one step: removes their authenticator and recovery codes, ends every session they have, writes one audit event with your name and the reason (counts only, no secret), and queues an email telling them. It does **not** change their password.
5. The person then signs in with the password as usual. The server lets them do one thing only: set up a new authenticator and save the new ten recovery codes. After that they are back to normal.
6. Replaying the same request with the same `Idempotency-Key` is safe: it changes nothing a second time and sends no second email.

Refused on purpose: a General Manager cannot do this even though they can edit lower users; a customer cannot; resetting yourself answers 403 `SELF_MFA_RESET_REFUSED`; a user with nothing to reset answers 409.

## Case 3: the Super Admin lost the authenticator

This needs a person with access to the production database. They run the operator script on a machine that can reach it.

1. **Suggested:** two people present or on a call, one of them the owner, so that one person alone is not both the requester and the operator. The script itself does not enforce this (SEC-048).
2. Set the environment names the script reads: `MONGODB_URI`, `MONGODB_DB`, and the other values the API needs in production (the same ones the API uses; the script refuses to start with an invalid environment). Put the values in the shell, never in a file in Git and never in a chat.
3. Dry run first. It changes nothing and says what it found:

   `npm run mfa:reset -w @kpf/api -- --email <the Super Admin's email> --reason "<why>" --operator "<operator's full name>"`

4. If it reports that two-step verification is set up for the Super Admin, run it again with `--yes` added. It then removes the authenticator and recovery codes, ends all of that user's sessions, writes an audit event whose actor is the system and which names the operator and the reason, and queues the notice email.
5. The Super Admin signs in with the password, sets up a new authenticator and saves the new recovery codes.

The script prints no secret. The operator name is typed text; it is recorded but not checked against any list of people.

## After any reset

- Check the audit log shows the reset with the right reason (the audit log is readable by Super Admin, General Manager and Assistant Manager).
- The person should store the new recovery codes somewhere that is not the phone that holds the authenticator.
- **Suggested:** if the reset followed a lost or stolen phone, also ask whether the password could be known to someone else, and change it. There is no web route for a management user to change their own password yet.

## Not built yet (so no procedure exists)

- **A management user who forgets the password.** The public password-reset route serves customers only. No script exists for this either; I have not invented one.
- Management user creation by email invitation (only the single Super Admin, created by the one-time activation claim, exists).
- A screen for any of the above; the management web application has only its login placeholder.
- Real email delivery: until the owner supplies an email provider, a sending domain and credentials, the "your two-step verification was reset" email is queued but not delivered. The person must be told by phone.

## The risk to understand

Today there is one Super Admin. If that person loses the authenticator and no one holds database access, there is no way back in. Keep at least one named person who can run the script, and keep the Super Admin's recovery codes in a safe place. Decide who that person is before go-live (OPEN-18 named the Super Admin as custodian, but the Super Admin cannot reset themselves).

## What has been tested

The web reset, the self-reset refusal, the replay, the General Manager refusal, the stale re-authentication refusal and the operator script (dry run and `--yes`) are tested over real HTTP and against a real MongoDB replica set in GitHub Actions (first passing on commit `2af33a1`; see `evidence/M15/github-actions-run.txt`). They are not tested against production, and the emailed notice is tested only against a local capture transport and a local SMTP test server.
