#!/usr/bin/env node
/**
 * Updates the existing web app deployment so its URL never changes.
 * The deployment ID lives in .deployment-id (create the first deployment in
 * the Apps Script editor; see README).
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const idFile = path.join(__dirname, '..', '.deployment-id');
if (!fs.existsSync(idFile)) {
  console.error('No .deployment-id yet. Make the first deployment in the Apps Script editor (Deploy → New deployment → Web app), then save its Deployment ID:\n  echo "<id>" > .deployment-id');
  process.exit(1);
}
const id = fs.readFileSync(idFile, 'utf8').trim();
const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
execFileSync('clasp', ['redeploy', id, '-d', `Update ${stamp}`], { stdio: 'inherit' });
