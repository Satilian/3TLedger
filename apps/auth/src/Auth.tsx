import styles from './auth.module.css';

export function Auth() {
  return (
    <main className={styles.landing}>
      <section className={styles.content} aria-labelledby="auth-title">
        <h1 id="auth-title">3T Ledger</h1>
        <p>Track your accounts, transactions, and budgets in one place.</p>
        <div className={styles.actions}>
          <a className={styles.signIn} href="/auth/sign-in">Sign in</a>
          <a className={styles.signUp} href="/auth/sign-up">Create an account</a>
        </div>
      </section>
    </main>
  );
}
