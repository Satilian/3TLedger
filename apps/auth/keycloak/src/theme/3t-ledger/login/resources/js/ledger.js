document.addEventListener('DOMContentLoaded', () => {
  if (document.documentElement.lang !== 'en') return;

  const subtitles = {
    'login-login': 'Sign in to continue to your personal workspace.',
    'login-register': 'Start with a clear picture of your money.',
  };
  const subtitle = subtitles[document.body.dataset.pageId];
  const header = document.getElementById('kc-page-title')?.parentElement;
  if (!subtitle || !header) return;

  const description = document.createElement('p');
  description.className = 'ledger-auth-description';
  description.textContent = subtitle;
  header.after(description);
});
