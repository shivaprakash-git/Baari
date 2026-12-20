import { useCallback, useEffect, useState } from 'react';
import type { PulseCategory, PulseSnapshot } from '@shared/logic/pulse';
import type { ReadyChecklistResult, VisitType } from '@shared/logic/ready';
import type { VisitPassport } from '@shared/logic/passport';
import { Banner, Button, Card, Screen, Toast } from '../components';
import { useT } from '../i18n/useT';
import type { Theme } from '../theme/useTheme';
import {
  clearPocketPass,
  loadPocketPass,
  savePocketPass,
  type PocketPassSnapshot,
} from '../utils/pocketPass';

const BASE_URL = (
  (import.meta.env.VITE_API_URL as string | undefined) ||
  (import.meta.env.VITE_API_BASE_URL as string | undefined) ||
  'http://127.0.0.1:3001'
).replace(/\/$/, '');

interface HospitalSummary {
  hospitalId: string;
  name: string;
  city: string;
  address: string;
  operatingHours: string;
  sourceType: 'OFFICIAL' | 'DEMO_DATA';
  departments: Array<{ departmentId: string; name: string; opdSchedule: string }>;
  pulse: PulseSnapshot;
}

export type Baari3Tab = 'pulse' | 'ready' | 'pass' | 'passport';

interface Baari3PageProps {
  tab: Baari3Tab;
  theme: Theme;
  onToggleTheme: () => void;
  onNavigate: (path: string) => void;
  onBack: () => void;
}

const PULSE_CATEGORIES: PulseCategory[] = [
  'REGISTRATION_OPEN',
  'REGISTRATION_DELAYED',
  'QUEUE_MOVING',
  'QUEUE_SLOW',
  'WAITING_AREA_AVAILABLE',
  'WAITING_AREA_FULL',
];

export default function Baari3Page({
  tab,
  theme,
  onToggleTheme,
  onNavigate,
  onBack,
}: Baari3PageProps) {
  const { lang } = useT();
  const hi = lang === 'hi';
  const [hospitals, setHospitals] = useState<HospitalSummary[]>([]);
  const [selectedHospitalId, setSelectedHospitalId] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [visitType, setVisitType] = useState<VisitType>('NEW');
  const [checklist, setChecklist] = useState<ReadyChecklistResult | null>(null);
  const [reportCat, setReportCat] = useState<PulseCategory>('QUEUE_MOVING');
  const [pocketPass, setPocketPass] = useState<PocketPassSnapshot | null>(null);
  const [visit, setVisit] = useState<Omit<VisitPassport, 'pendingTaskToken'> | null>(null);
  const [needsLab, setNeedsLab] = useState(true);
  const [needsPharmacy, setNeedsPharmacy] = useState(true);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [offlineWarn, setOfflineWarn] = useState(false);

  const loadHospitals = useCallback(async () => {
    try {
      const res = await fetch(`${BASE_URL}/hospitals`);
      if (!res.ok) throw new Error('HTTP error');
      const data = (await res.json()) as { hospitals: HospitalSummary[] };
      setHospitals(data.hospitals);
      setSelectedHospitalId(current => current || data.hospitals[0]?.hospitalId || '');
      setDepartmentId(current => current || data.hospitals[0]?.departments[0]?.departmentId || '');
      setOfflineWarn(false);
    } catch {
      setOfflineWarn(true);
    }
  }, []);

  useEffect(() => {
    void loadHospitals();
    void loadPocketPass().then(setPocketPass);
  }, [loadHospitals]);

  useEffect(() => {
    if (tab !== 'pulse') return;
    const refresh = () => { if (document.visibilityState === 'visible') void loadHospitals(); };
    const timer = window.setInterval(refresh, 30000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [tab, loadHospitals]);

  const loadChecklist = async () => {
    try {
      const res = await fetch(
        `${BASE_URL}/hospitals/${encodeURIComponent(selectedHospitalId)}/ready?departmentId=${encodeURIComponent(departmentId)}&visitType=${visitType}`
      );
      if (!res.ok) return;
      const data = (await res.json()) as { checklist: ReadyChecklistResult };
      setChecklist(data.checklist);
    } catch {
      setToastMsg(hi ? 'ऑफ़लाइन — पॉकेट पास देखें' : 'Offline — check Pocket Pass');
    }
  };

  const submitPulseReport = async () => {
    try {
      const res = await fetch(
        `${BASE_URL}/hospitals/${encodeURIComponent(selectedHospitalId)}/pulse/reports`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ category: reportCat }),
        }
      );
      if (res.status === 429) {
        setToastMsg(hi ? 'सीमा पूरी हो गई है।' : 'Report limit reached.');
        return;
      }
      if (!res.ok) throw new Error('Failed');
      setToastMsg(hi ? 'रिपोर्ट भेज दी गई।' : 'Observation submitted.');
      void loadHospitals();
    } catch {
      setToastMsg(hi ? 'रिपोर्ट भेजने में समस्या हुई।' : 'Could not send report.');
    }
  };

  const saveReadyToPass = async () => {
    if (!checklist) return;
    const saved = await savePocketPass({
      hospitalName: checklist.hospitalName,
      readyChecklist: {
        departmentName: checklist.departmentName,
        visitType: checklist.visitType,
        items: checklist.items,
        opdSchedule: checklist.opdSchedule,
        instructions: checklist.registrationInstructions,
      },
    });
    setPocketPass(saved);
    setToastMsg(hi ? 'पॉकेट पास में सेव हो गया।' : 'Saved to Offline Pocket Pass.');
  };

  const createVisit = async () => {
    try {
      const res = await fetch(`${BASE_URL}/visits`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          hospitalId: selectedHospitalId,
          visitType,
          needsLab,
          needsResults: needsLab,
          needsPharmacy,
        }),
      });
      if (!res.ok) {
        setToastMsg(hi ? 'पासपोर्ट बनाने की सीमा पूरी हो गई।' : 'Could not create Visit Passport.');
        return;
      }
      const data = (await res.json()) as { visit: Omit<VisitPassport, 'pendingTaskToken'> };
      setVisit(data.visit);
      const saved = await savePocketPass({
        hospitalName: data.visit.hospitalName,
        passport: {
          visitId: data.visit.visitId,
          currentStage: data.visit.currentStage,
          applicableStages: data.visit.applicableStages,
          workflowStatus: data.visit.workflowStatus,
        },
      });
      setPocketPass(saved);
    } catch {
      setToastMsg(hi ? 'नेटवर्क समस्या।' : 'Network error.');
    }
  };

  const completeStage = async (stage: string) => {
    if (!visit) return;
    const res = await fetch(
      `${BASE_URL}/visits/${encodeURIComponent(visit.visitId)}/stages/${encodeURIComponent(stage)}/complete`,
      { method: 'POST' }
    );
    if (!res.ok) return;
    const data = (await res.json()) as { visit: Omit<VisitPassport, 'pendingTaskToken'> };
    setVisit(data.visit);
    const saved = await savePocketPass({
      hospitalName: data.visit.hospitalName,
      passport: {
        visitId: data.visit.visitId,
        currentStage: data.visit.currentStage,
        applicableStages: data.visit.applicableStages,
        workflowStatus: data.visit.workflowStatus,
      },
    });
    setPocketPass(saved);
  };

  const resumeVisit = async () => {
    if (!pocketPass?.passport) return;
    try {
      const res = await fetch(`${BASE_URL}/visits/${encodeURIComponent(pocketPass.passport.visitId)}`);
      if (!res.ok) throw new Error('Visit unavailable');
      const data = (await res.json()) as { visit: Omit<VisitPassport, 'pendingTaskToken'> };
      setVisit(data.visit);
      onNavigate('/passport');
    } catch {
      setToastMsg(hi ? 'विज़िट नहीं खुल सकी।' : 'Could not open this visit. Check your connection.');
    }
  };

  const selectedHospital = hospitals.find((h) => h.hospitalId === selectedHospitalId);
  const selectHospital = (id: string) => {
    setSelectedHospitalId(id);
    setDepartmentId(hospitals.find(h => h.hospitalId === id)?.departments[0]?.departmentId ?? '');
    setChecklist(null);
  };

  return (
    <Screen
      theme={theme}
      onToggleTheme={onToggleTheme}
      headerTitle={
        tab === 'pulse'
          ? 'Baari Pulse'
          : tab === 'ready'
            ? 'Baari Ready'
            : tab === 'pass'
              ? hi
                ? 'पॉकेट पास'
                : 'Pocket Pass'
              : hi
                ? 'विज़िट पासपोर्ट'
                : 'Visit Passport'
      }
      onBack={onBack}
      maxWidthClass="max-w-lg"
    >
      {/* Compact navigation tabs */}
      <div className="grid grid-cols-4 gap-1.5 rounded-[var(--radius-md)] border border-border bg-surface-sunken p-1 text-xs font-bold">
        {(['pulse', 'ready', 'pass', 'passport'] as Baari3Tab[]).map((tKey) => (
          <button
            key={tKey}
            type="button"
            onClick={() => onNavigate(`/${tKey}`)}
            className={[
              'min-h-[40px] rounded-[var(--radius-sm)] px-1',
              tab === tKey ? 'bg-accent text-accent-ink' : 'text-text-muted',
            ].join(' ')}
          >
            {tKey === 'pulse'
              ? 'Pulse'
              : tKey === 'ready'
                ? 'Ready'
                : tKey === 'pass'
                  ? hi
                    ? 'पास'
                    : 'Pass'
                  : hi
                    ? 'यात्रा'
                    : 'Visit'}
          </button>
        ))}
      </div>

      {offlineWarn && tab !== 'pass' ? (
        <Banner tone="offline">
          {hi
            ? 'आप ऑफ़लाइन हैं। सेव की गई जानकारी के लिए पॉकेट पास खोलें।'
            : 'Offline. Open Pocket Pass for saved information.'}
        </Banner>
      ) : null}

      {/* 1. Baari Pulse */}
      {tab === 'pulse' ? (
        <div className="space-y-3">
          {!hospitals.length ? (
            <Card className="text-sm text-text-muted">
              {hi ? 'अभी कोई अस्पताल सूचीबद्ध नहीं है।' : 'No hospitals are listed yet.'}
            </Card>
          ) : null}
          {hospitals.map((h) => (
            <Card key={h.hospitalId} className="space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-base font-bold text-text">{h.name}</p>
                  <p className="text-xs text-text-muted">{h.city} · {h.operatingHours}</p>
                </div>
                <span className="shrink-0 rounded-[var(--radius-pill)] bg-surface-sunken px-2 py-0.5 text-[11px] font-semibold text-text-muted">
                  {h.sourceType === 'DEMO_DATA' ? 'DEMO DATA' : 'OFFICIAL'}
                </span>
              </div>
              <div className="rounded-[var(--radius-md)] border border-border bg-surface-sunken p-2.5 text-xs space-y-1">
                <p>
                  <strong>{hi ? 'आधिकारिक:' : 'Official:'}</strong>{' '}
                  {h.pulse.officialStatus ?? (hi ? 'उपलब्ध नहीं' : 'None reported')}
                  {h.pulse.officialUpdatedAt ? ` · ${new Date(h.pulse.officialUpdatedAt).toLocaleTimeString()}` : ''}
                </p>
                {h.pulse.volunteerStatus ? (
                  <p><strong>{hi ? 'स्वयंसेवक:' : 'Verified volunteer:'}</strong> {h.pulse.volunteerStatus}</p>
                ) : null}
                <p>
                  <strong>{hi ? 'समुदाय:' : 'Community:'}</strong> {h.pulse.communitySignal} (
                  {h.pulse.communityConfidence} · {h.pulse.recentObservationCount})
                </p>
              </div>
            </Card>
          ))}

          <Card className="space-y-2.5">
            <p className="text-sm font-bold text-text">
              {hi ? 'ज़मीनी स्थिति साझा करें' : 'Share ground observation'}
            </p>
            <select
              className="min-h-[44px] w-full rounded-[var(--radius-md)] border border-border bg-surface px-3 text-sm text-text"
              value={selectedHospitalId}
              onChange={(e) => selectHospital(e.target.value)}
            >
              {hospitals.map((h) => (
                <option key={h.hospitalId} value={h.hospitalId}>{h.name}</option>
              ))}
            </select>
            <select
              className="min-h-[44px] w-full rounded-[var(--radius-md)] border border-border bg-surface px-3 text-sm text-text"
              value={reportCat}
              onChange={(e) => setReportCat(e.target.value as PulseCategory)}
            >
              {PULSE_CATEGORIES.map((c) => (
                <option key={c} value={c}>{c.replace(/_/g, ' ')}</option>
              ))}
            </select>
            <Button variant="primary" fullWidth onClick={() => void submitPulseReport()}>
              {hi ? 'रिपोर्ट भेजें' : 'Submit report'}
            </Button>
          </Card>
        </div>
      ) : null}

      {/* 2. Baari Ready */}
      {tab === 'ready' ? (
        <div className="space-y-3">
          <Card className="space-y-2.5">
            <select
              className="min-h-[44px] w-full rounded-[var(--radius-md)] border border-border bg-surface px-3 text-sm text-text"
              value={selectedHospitalId}
              onChange={(e) => {
                selectHospital(e.target.value);
              }}
            >
              {hospitals.map((h) => (
                <option key={h.hospitalId} value={h.hospitalId}>{h.name}</option>
              ))}
            </select>
            <select
              className="min-h-[44px] w-full rounded-[var(--radius-md)] border border-border bg-surface px-3 text-sm text-text"
              value={departmentId}
              onChange={(e) => setDepartmentId(e.target.value)}
            >
              {(selectedHospital?.departments ?? []).map((d) => (
                <option key={d.departmentId} value={d.departmentId}>{d.name}</option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-2">
              <Button variant={visitType === 'NEW' ? 'primary' : 'secondary'} onClick={() => setVisitType('NEW')}>
                {hi ? 'नया विज़िट' : 'New visit'}
              </Button>
              <Button variant={visitType === 'FOLLOW_UP' ? 'primary' : 'secondary'} onClick={() => setVisitType('FOLLOW_UP')}>
                {hi ? 'फ़ॉलो-अप' : 'Follow-up'}
              </Button>
            </div>
            <Button variant="primary" fullWidth onClick={() => void loadChecklist()}>
              {hi ? 'चेकलिस्ट देखें' : 'Show checklist'}
            </Button>
          </Card>

          {checklist ? (
            <Card className="space-y-2.5">
              <p className="text-base font-bold text-text">{checklist.departmentName}</p>
              <p className="text-xs text-text-muted">{checklist.opdSchedule} · {checklist.sourceType}</p>
              <p className="text-sm text-text">{checklist.registrationInstructions}</p>
              {checklist.notices.map((notice, i) => <Banner key={i} tone="info">{notice}</Banner>)}
              {checklist.isExpired ? (
                <Banner tone="warning">{hi ? 'यह जानकारी पुरानी हो सकती है।' : 'This information may be expired.'}</Banner>
              ) : null}
              <ul className="list-disc space-y-1 pl-5 text-sm text-text">
                {checklist.items.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
              <Button variant="secondary" fullWidth onClick={() => void saveReadyToPass()}>
                {hi ? 'पॉकेट पास में सेव करें' : 'Save to Pocket Pass'}
              </Button>
            </Card>
          ) : null}
        </div>
      ) : null}

      {/* 3. Baari Offline Pocket Pass */}
      {tab === 'pass' ? (
        <div className="space-y-3">
          <Banner tone="info">
            {hi
              ? 'यह सेव की गई ऑफ़लाइन जानकारी है। लाइव स्थिति के लिए इंटरनेट से जुड़ें। साझा फोन पर बाद में साफ़ कर दें।'
              : "You're viewing saved information. Reconnect to check the current queue. Clear on shared devices."}
          </Banner>
          {pocketPass ? (
            <Card className="space-y-2.5">
              <p className="text-base font-bold text-text">{pocketPass.hospitalName ?? 'Baari'}</p>
              <p className="text-xs text-text-muted">
                {hi ? 'अंतिम सेव:' : 'Last saved:'} {new Date(pocketPass.savedAt).toLocaleString()}
              </p>
              {typeof pocketPass.tokenNumber === 'number' ? (
                <div className="space-y-1 border-t border-border pt-2 text-sm">
                  <p className="font-bold tabular-nums text-text">
                    {hi ? 'टोकन नंबर:' : 'Token:'} #{pocketPass.tokenNumber}
                  </p>
                  <p className="text-xs text-text-muted">
                    {hi ? 'अंतिम स्थिति:' : 'Last status:'} {pocketPass.lastQueueStatus ?? '—'} ·{' '}
                    {hi ? 'चल रहा था:' : 'Serving:'} #{pocketPass.lastNowServing ?? 0} ·{' '}
                    {hi ? 'आगे:' : 'Ahead:'} {pocketPass.lastPeopleAhead ?? 0}
                  </p>
                </div>
              ) : null}
              {pocketPass.readyChecklist ? (
                <div className="space-y-1 border-t border-border pt-2 text-sm">
                  <p className="font-bold">{pocketPass.readyChecklist.departmentName}</p>
                  <ul className="list-disc pl-5 text-xs">
                    {pocketPass.readyChecklist.items.map((i, idx) => (
                      <li key={idx}>{i}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {pocketPass.passport ? (
                <div className="border-t border-border pt-2 text-xs">
                  <strong>{hi ? 'पासपोर्ट चरण:' : 'Passport stage:'}</strong>{' '}
                  {pocketPass.passport.currentStage} ({pocketPass.passport.workflowStatus})
                  <Button variant="secondary" fullWidth onClick={() => void resumeVisit()}>
                    {hi ? 'विज़िट फिर खोलें' : 'Resume visit'}
                  </Button>
                </div>
              ) : null}
              <Button
                variant="secondary"
                fullWidth
                onClick={async () => {
                  await clearPocketPass();
                  setPocketPass(null);
                  setToastMsg(hi ? 'ऑफ़लाइन डेटा हटाया गया।' : 'Offline data cleared.');
                }}
              >
                {hi ? 'ऑफ़लाइन डेटा साफ़ करें' : 'Clear offline data'}
              </Button>
            </Card>
          ) : (
            <Card className="text-sm text-text-muted">
              {hi
                ? 'अभी कोई पॉकेट पास सेव नहीं है। Baari Ready या Visit Passport से सेव करें।'
                : 'No Pocket Pass saved yet. Save one from Baari Ready or Visit Passport.'}
            </Card>
          )}
        </div>
      ) : null}

      {/* 4. Baari Visit Journey / Passport */}
      {tab === 'passport' ? (
        <div className="space-y-3">
          {!visit ? (
            <Card className="space-y-2.5">
              <p className="text-sm font-bold text-text">
                {hi ? 'नया विज़िट पासपोर्ट बनाएं' : 'Start a Visit Passport'}
              </p>
              <select
                aria-label={hi ? 'अस्पताल चुनें' : 'Select hospital'}
                className="min-h-[44px] w-full rounded-[var(--radius-md)] border border-border bg-surface px-3 text-sm text-text"
                value={selectedHospitalId}
                onChange={e => selectHospital(e.target.value)}
              >
                {hospitals.map(h => <option key={h.hospitalId} value={h.hospitalId}>{h.name}</option>)}
              </select>
              {pocketPass?.passport ? (
                <Button variant="secondary" fullWidth onClick={() => void resumeVisit()}>
                  {hi ? 'पिछली विज़िट खोलें' : 'Resume saved visit'}
                </Button>
              ) : null}
              <label className="flex items-center gap-2 text-sm text-text">
                <input type="checkbox" checked={needsLab} onChange={(e) => setNeedsLab(e.target.checked)} />
                <span>{hi ? 'लैब / जांच शामिल करें' : 'Include Lab / Investigation'}</span>
              </label>
              <label className="flex items-center gap-2 text-sm text-text">
                <input
                  type="checkbox"
                  checked={needsPharmacy}
                  onChange={(e) => setNeedsPharmacy(e.target.checked)}
                />
                <span>{hi ? 'दवाई / फ़ार्मेसी शामिल करें' : 'Include Pharmacy'}</span>
              </label>
              <Button variant="primary" fullWidth onClick={() => void createVisit()}>
                {hi ? 'पासपोर्ट शुरू करें' : 'Create Visit Passport'}
              </Button>
            </Card>
          ) : (
            <Card className="space-y-3">
              <div>
                <p className="text-base font-bold text-text">{visit.hospitalName}</p>
                <p className="text-xs text-text-muted">
                  {visit.visitDate} · {visit.workflowStatus}
                </p>
              </div>
              <div className="divide-y divide-border rounded-[var(--radius-md)] border border-border">
                {visit.applicableStages.map((s) => {
                  const st = visit.stageStatuses[s] ?? 'PENDING';
                  const isCurrent = visit.currentStage === s && visit.workflowStatus === 'RUNNING' && s !== 'COMPLETED';
                  return (
                    <div key={s} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                      <span className="font-semibold text-text">{s}</span>
                      {isCurrent ? (
                        <Button variant="primary" onClick={() => void completeStage(s)}>
                          {hi ? 'पूरा करें' : 'Complete'}
                        </Button>
                      ) : (
                        <span className="text-xs font-medium text-text-muted">{st}</span>
                      )}
                    </div>
                  );
                })}
              </div>
            </Card>
          )}
        </div>
      ) : null}

      <Toast message={toastMsg} onDismiss={() => setToastMsg(null)} />
    </Screen>
  );
}
