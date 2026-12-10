import fs from 'node:fs';

if (fs.existsSync('.env')) process.loadEnvFile('.env'); // Node 20.12+
for (const key of ['APP_URL', 'LOGIN_EMAIL']) {
  if (!process.env[key]) throw new Error(`Missing ${key} in .env`);
}

export default {
  url: process.env.APP_URL,            // landing page
  applyUrl: process.env.APPLY_URL || '',                          // direct application URL (recommended)
  email: process.env.LOGIN_EMAIL,
  formFile: 'form.json',
  dataFile: 'data.json',
  submit: false,                         // true = click Complete at the end

  // Adjust to match your site (npx playwright codegen <url> shows locators)
  login: {
    // header LOGIN button (exact, so it doesn't match "Login with ...")
    open:      p => p.getByRole('link', { name: /^login$/i })
                    .or(p.getByRole('button', { name: /^login$/i })).first(),
    // "Choose login option" page
    chooseOtp: p => p.getByRole('button', { name: 'Login with OTP' })
                    .or(p.getByRole('link', { name: 'Login with OTP' })),
    email:    p => p.getByPlaceholder('Enter', { exact: true }),
    sendOtp:  p => p.getByRole('button', { name: 'Get OTP' }) .or(p.getByRole('link', { name: 'Get OTP' })),
    otp:      p => p.getByRole('textbox').first(),
    verify:   p => p.getByRole('button', { name: /verify|submit|confirm/i }).or(p.getByRole('link', { name: 'Sign In' })),
    loggedIn: p => p.locator('.user-display'), // name badge in the header
  },
  // Only used when applyUrl is empty
  newApplication: p => p.getByRole('button', { name: /new application|apply/i }),
};