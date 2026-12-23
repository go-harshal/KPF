import BrandColoursSetting from '../../../components/BrandColoursSetting.js';
import CashPolicySetting from '../../../components/CashPolicySetting.js';
import CategoriesSetting from '../../../components/CategoriesSetting.js';
import AdvanceOrdersSetting from '../../../components/AdvanceOrdersSetting.js';
import ClosuresSetting from '../../../components/ClosuresSetting.js';
import ContactSetting from '../../../components/ContactSetting.js';
import InvoiceSetting from '../../../components/InvoiceSetting.js';
import ConsolidatedSetting from '../../../components/ConsolidatedSetting.js';
import StockEvidenceSetting from '../../../components/StockEvidenceSetting.js';
import CounterCashSetting from '../../../components/CounterCashSetting.js';
import LogoSetting from '../../../components/LogoSetting.js';
import KpiVisibilitySetting from '../../../components/KpiVisibilitySetting.js';
import MaskingSetting from '../../../components/MaskingSetting.js';
import PickupHoursSetting from '../../../components/PickupHoursSetting.js';
import SettingsForm from '../../../components/SettingsForm.js';
import TargetsSetting from '../../../components/TargetsSetting.js';
import TicketStagesSetting from '../../../components/TicketStagesSetting.js';
import TicketPolicySetting from '../../../components/TicketPolicySetting.js';
import { currentLanguage } from '../../../lib/server-lang.js';
import { currentRole } from '../../../lib/server-session.js';

export const metadata = { title: 'Settings | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function SettingsPage() {
  const lang = await currentLanguage();
  const role = await currentRole();
  // Cards load one by one; those below a loading one stay hidden, so nothing already on screen jumps (PRD 22).
  return (
    <div lang={lang} className="card-stack">
      <SettingsForm lang={lang} />
      {role === 'SUPER_ADMIN' && <ContactSetting lang={lang} />}
      {role === 'SUPER_ADMIN' && <InvoiceSetting lang={lang} />}
      {role === 'SUPER_ADMIN' && <PickupHoursSetting lang={lang} />}
      {role === 'SUPER_ADMIN' && <ClosuresSetting lang={lang} />}
      {role === 'SUPER_ADMIN' && <AdvanceOrdersSetting lang={lang} />}
      {role === 'SUPER_ADMIN' && <CategoriesSetting lang={lang} />}
      {role === 'SUPER_ADMIN' && <TargetsSetting lang={lang} />}
      {role === 'SUPER_ADMIN' && <TicketStagesSetting lang={lang} />}
      {role === 'SUPER_ADMIN' && <TicketPolicySetting lang={lang} />}
      {role === 'SUPER_ADMIN' && <CounterCashSetting lang={lang} />}
      {(role === 'SUPER_ADMIN' || role === 'GENERAL_MANAGER') && <CashPolicySetting lang={lang} />}
      {role === 'SUPER_ADMIN' && <LogoSetting lang={lang} />}
      {role === 'SUPER_ADMIN' && <BrandColoursSetting lang={lang} />}
      {role === 'SUPER_ADMIN' && <ConsolidatedSetting lang={lang} />}
      {role === 'SUPER_ADMIN' && <StockEvidenceSetting lang={lang} />}
      {role === 'SUPER_ADMIN' && <MaskingSetting lang={lang} />}
      {role === 'SUPER_ADMIN' && <KpiVisibilitySetting lang={lang} />}
    </div>
  );
}
