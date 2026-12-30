// Imported first by server/index.mjs so the API refuses to start without a real JWT secret.
// Kept as a separate module so scripts that import auth.mjs for password hashing
// (server/seed.mjs, scripts/create-admin.mjs) still work without JWT_SECRET.

const secret = process.env.JWT_SECRET;
if (!secret || !secret.trim()) {
  console.error(
    'JWT_SECRET is not set. Set JWT_SECRET to a long random string before starting the server.\n' +
      'Example (PowerShell): $env:JWT_SECRET = "<random value>"; npm start\n' +
      'Example (bash):      JWT_SECRET="<random value>" npm start\n' +
      'For local development, `npm run dev` supplies its own development-only secret.'
  );
  process.exit(1);
}
if (secret.trim().length < 32) {
  console.warn('JWT_SECRET is short. Use at least 32 random characters, or sign-in tokens could be forged.');
}
