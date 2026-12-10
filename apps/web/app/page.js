import Link from 'next/link';

export default function Home() {
  return (
    <main id="main">
      <h1>KPF Management Portal</h1>
      <p>Development scaffold. No data, no sign-in and no business function exists yet.</p>
      <p>
        <Link href="/login">Go to sign-in</Link>
      </p>
    </main>
  );
}
