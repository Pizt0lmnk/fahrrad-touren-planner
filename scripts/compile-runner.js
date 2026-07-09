import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const distHtmlPath = path.join(process.cwd(), 'dist', 'index.html');
if (!fs.existsSync(distHtmlPath)) {
  console.error("Error: dist/index.html not found. Please run 'npm run build' first.");
  process.exit(1);
}

const htmlContent = fs.readFileSync(distHtmlPath, 'utf8');

// Escape backticks and backslashes so they are safe in a template literal inside the Node script
const escapedHtml = htmlContent
  .replace(/\\/g, '\\\\')
  .replace(/`/g, '\\`')
  .replace(/\${/g, '\\${');

const runnerContent = `#!/bin/sh
# Trip Planner - Single-File Launcher
# Double-click this file or execute it in your terminal to run the app locally.

node - << 'EOF'
const http = require('node:http');
const { exec } = require('node:child_process');

const html = \`${escapedHtml}\`;

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
});

server.listen(0, '127.0.0.1', () => {
  const port = server.address().port;
  const url = 'http://127.0.0.1:' + port;
  console.log('');
  console.log('==================================================');
  console.log('🚲  Trip Planner Local Server');
  console.log('==================================================');
  console.log('');
  console.log('  - App URL:   ' + url);
  console.log('  - Status:    Active and running');
  console.log('  - Shutdown:  Press Ctrl+C in this terminal to stop');
  console.log('');
  console.log('==================================================');
  console.log('');
  
  // Open the browser automatically
  const start = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start' : 'xdg-open';
  exec(start + ' ' + url);
});
EOF
`;

const runnerName = 'trip-planner.command';

console.log(`Writing single-file launcher to ${runnerName}...`);
fs.writeFileSync(runnerName, runnerContent, { mode: 0o755 });

try {
  execSync(`chmod +x ${runnerName}`);
  console.log(`Made ${runnerName} executable.`);
} catch (err) {
  console.warn(`Could not set executable permission on ${runnerName}:`, err);
}

console.log(`\n🎉 Success! Created standalone launcher: ./${runnerName}\n`);
