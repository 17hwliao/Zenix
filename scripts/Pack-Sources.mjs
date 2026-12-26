// Zenix does not bundle, fetch, or distribute third-party music source scripts.
console.error(
  'Zenix strictly enforces a zero-bundled-source compliance policy.\n'
  + 'Bundling or redistributing third-party music sources is disabled.\n'
  + 'Users may independently import local audio or custom Zenix source packages at their own discretion.',
);
process.exit(1);
