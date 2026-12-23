import CashList from '../../../components/CashList.js';
import { canOpen } from '../../../lib/nav.js';
import { currentLanguage } from '../../../lib/server-lang.js';
import { currentAccess } from '../../../lib/server-session.js';

export const metadata = { title: 'Cash | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function CashPage() {
  const lang = await currentLanguage();
  const access = await currentAccess();
  return (
    <div lang={lang}>
      <CashList
        lang={lang}
        canWithdraw={canOpen(access, 'cashCollection', ['override'])}
        canCorrect={canOpen(access, 'cashCollection', ['override'])}
        canDecide={canOpen(access, 'cashCollection', ['decide'])}
        canBank={canOpen(access, 'cashBankReference', ['write'])}
      />
    </div>
  );
}
