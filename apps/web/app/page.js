import { redirect } from 'next/navigation';

// The portal has no public home page: go to it, and it asks for a sign-in when there is none.
export default function Home() {
  redirect('/portal');
}
