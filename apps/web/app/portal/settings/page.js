import SettingsForm from '../../../components/SettingsForm.js';
import { currentLanguage } from '../../../lib/server-lang.js';

export const metadata = { title: 'Settings | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function SettingsPage() {
  const lang = await currentLanguage();
  return (
    <div lang={lang}>
      <SettingsForm lang={lang} />
    </div>
  );
}
