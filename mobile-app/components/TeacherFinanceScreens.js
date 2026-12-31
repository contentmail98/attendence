import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Keyboard,
  Linking,
  Modal,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import TextInput from './StyledTextInput';
import {
  AnimatedCounter,
  AnimatedEntrance,
  AnimatedProgressBar,
  AnimatedSegmentedPill,
  SkeletonCardList,
} from './AnimatedPrimitives';
import { downloadAndOpenMaskedDocument } from './maskedDownloader';

function todayYmd() {
  return new Date().toISOString().slice(0, 10);
}

function addDaysYmd(baseYmd, days) {
  const d = new Date((baseYmd || todayYmd()) + 'T00:00:00');
  if (isNaN(d.getTime())) return todayYmd();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = setTimeout(() => {
      if (controller) controller.abort();
      reject(new Error(`Request timed out after ${timeoutMs / 1000}s.`));
    }, timeoutMs);

    fetch(url, controller ? { ...options, signal: controller.signal } : options)
      .then((res) => {
        clearTimeout(timer);
        resolve(res);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err?.name === 'AbortError' ? new Error('Network request timed out.') : err);
      });
  });
}

const INSTALLMENT_FREQUENCIES = [
  { key: 'MONTHLY', label: 'Monthly', subtitle: 'Every 1 mo', stepMonths: 1, defaultCount: 3, titlePrefix: 'Installment' },
  { key: 'QUARTERLY', label: 'Quarterly', subtitle: 'Every 3 mo', stepMonths: 3, defaultCount: 4, titlePrefix: 'Quarter' },
  { key: 'TRI_ANNUALLY', label: 'Tri-Annually', subtitle: 'Every 4 mo', stepMonths: 4, defaultCount: 3, titlePrefix: 'Tri-Annual' },
  { key: 'BI_ANNUALLY', label: 'Bi-Annually', subtitle: 'Every 6 mo', stepMonths: 6, defaultCount: 2, titlePrefix: 'Half-Year' },
];

const BILL_SPLIT_PRESETS = [
  { key: 'AUTO', label: 'Smart (50-50 / 50-25-25 / 25×4)', pcts: null },
  { key: '50_50', label: '2 Inst: 50% + 50%', pcts: [50, 50] },
  { key: '50_25_25', label: '3 Inst: 50% + 25% + 25%', pcts: [50, 25, 25] },
  { key: '25_25_25_25', label: '4 Inst: 25% × 4', pcts: [25, 25, 25, 25] },
  { key: '60_40', label: '2 Inst: 60% + 40%', pcts: [60, 40] },
  { key: '40_30_30', label: '3 Inst: 40% + 30% + 30%', pcts: [40, 30, 30] },
  { key: 'EQUAL', label: 'Equal Split', pcts: null },
  { key: 'CUSTOM', label: 'Custom % Split', pcts: null },
];

function getPresetPercentages(presetKey, count) {
  const found = BILL_SPLIT_PRESETS.find((p) => p.key === presetKey);
  if (found && Array.isArray(found.pcts)) return [...found.pcts];
  if (presetKey === 'AUTO') {
    if (count === 2) return [50, 50];
    if (count === 3) return [50, 25, 25];
    if (count === 4) return [25, 25, 25, 25];
  }
  const base = Math.floor(10000 / count) / 100;
  let acc = 0;
  return Array.from({ length: count }, (_, idx) => {
    if (idx === count - 1) return Math.round((100 - acc) * 100) / 100;
    acc += base;
    return base;
  });
}

function getFrequencyConfig(freqKey) {
  return INSTALLMENT_FREQUENCIES.find((f) => f.key === freqKey) || INSTALLMENT_FREQUENCIES[0];
}

function addMonthsYmd(baseYmd, months) {
  const parts = String(baseYmd || todayYmd()).split('-').map((n) => parseInt(n, 10));
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return todayYmd();
  const [y, m, d] = parts;
  const totalMonths = y * 12 + (m - 1) + months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonthIndex = ((totalMonths % 12) + 12) % 12;
  const maxDay = new Date(Date.UTC(targetYear, targetMonthIndex + 1, 0)).getUTCDate();
  const clampedDay = Math.min(d, maxDay);
  const mm = String(targetMonthIndex + 1).padStart(2, '0');
  const dd = String(clampedDay).padStart(2, '0');
  return `${targetYear}-${mm}-${dd}`;
}

function BrandingHeaderStrip({ serverUrl, instituteMeta, onEditBranding }) {
  if (!onEditBranding) return null;
  const hasLogo = !!(instituteMeta?.has_logo && instituteMeta?.logo_url);
  return (
    <TouchableOpacity style={styles.brandingStrip} onPress={onEditBranding} activeOpacity={0.85}>
      {hasLogo ? (
        <Image source={{ uri: `${serverUrl}${instituteMeta.logo_url}` }} style={styles.brandingLogoImg} resizeMode="contain" />
      ) : (
        <View style={styles.brandingLogoFallback}>
          <Text style={styles.brandingLogoFallbackTxt}>
            {(instituteMeta?.name || 'I').charAt(0).toUpperCase()}
          </Text>
        </View>
      )}
      <View style={{ flex: 1, marginLeft: 10 }}>
        <Text style={styles.brandingTitle} numberOfLines={1}>
          {instituteMeta?.name || 'Institute PDF Header'}
        </Text>
        <Text style={styles.brandingSub} numberOfLines={1}>
          {hasLogo ? 'Logo & Address configured for PDF' : 'Tap to upload Institute Logo & Header details'}
        </Text>
      </View>
      <Text style={styles.brandingEditBtn}>Edit Logo ›</Text>
    </TouchableOpacity>
  );
}

function SearchableSelector({
  label,
  valueLabel,
  placeholder,
  options,
  selectedValue,
  onSelect,
  searchPlaceholder = 'Search...',
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  useEffect(() => {
    if (!query) { setDebouncedQuery(''); return; }
    const timer = setTimeout(() => setDebouncedQuery(query), 200);
    return () => clearTimeout(timer);
  }, [query]);

  const filtered = (options || []).filter((opt) => {
    const q = debouncedQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      (opt.label || '').toLowerCase().includes(q) ||
      (opt.subLabel || '').toLowerCase().includes(q) ||
      String(opt.value || '').toLowerCase().includes(q)
    );
  });

  return (
    <View style={{ marginBottom: 10 }}>
      <Text style={styles.fieldLbl}>{label}</Text>
      <TouchableOpacity
        style={styles.selectorTrigger}
        onPress={() => {
          Keyboard.dismiss();
          setQuery('');
          setOpen(true);
        }}
        activeOpacity={0.8}
      >
        <Text
          style={[styles.selectorValueTxt, !selectedValue && { color: '#94A3B8', fontWeight: '600' }]}
          numberOfLines={1}
        >
          {valueLabel || placeholder}
        </Text>
        <Text style={styles.selectorArrow}>▼</Text>
      </TouchableOpacity>

      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { maxHeight: '78%' }]}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <Text style={styles.cardHeading}>{label.replace(' *', '')}</Text>
              <TouchableOpacity onPress={() => setOpen(false)} style={{ padding: 6 }}>
                <Text style={{ fontSize: 16, fontWeight: '900', color: '#64748B' }}>✕</Text>
              </TouchableOpacity>
            </View>
            <TextInput
              style={styles.input}
              placeholder={searchPlaceholder}
              value={query}
              onChangeText={setQuery}
            />
            <ScrollView style={{ maxHeight: 340 }} keyboardShouldPersistTaps="handled">
              {filtered.length === 0 ? (
                <Text style={{ textAlign: 'center', color: '#94A3B8', fontSize: 12, paddingVertical: 20 }}>
                  No matching entries found.
                </Text>
              ) : (
                filtered.map((opt) => {
                  const active = String(opt.value) === String(selectedValue);
                  return (
                    <TouchableOpacity
                      key={String(opt.value)}
                      style={[styles.selectorOption, active && styles.selectorOptionActive]}
                      onPress={() => {
                        onSelect(opt.value);
                        setOpen(false);
                      }}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.selectorOptTitle, active && { color: '#3730A3' }]}>
                          {opt.label}
                        </Text>
                        {!!opt.subLabel && <Text style={styles.selectorOptSub}>{opt.subLabel}</Text>}
                      </View>
                      {active && <Text style={{ color: '#4F46E5', fontWeight: '900' }}>✓</Text>}
                    </TouchableOpacity>
                  );
                })
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}

// =====================================================================
// 1. TEACHER COURSE BILLING & INSTALLMENTS SCREEN
// =====================================================================
export function TeacherBillingScreen({
  serverUrl,
  instituteCode,
  instituteName,
  instituteMeta,
  teacherToken,
  allStudents,
  instituteClasses = [],
  onEditBranding,
  onAuthInvalid,
}) {
  const [plans, setPlans] = useState([]);
  const [summary, setSummary] = useState({});
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [showCreateForm, setShowCreateForm] = useState(false);

  // Create Fee Plan form state
  const [selectedStudentId, setSelectedStudentId] = useState(
    allStudents[0]?.student_id || ''
  );
  const [courseSelection, setCourseSelection] = useState('');
  const [courseName, setCourseName] = useState('');
  const [admissionDate, setAdmissionDate] = useState(todayYmd());
  const [totalFee, setTotalFee] = useState('');
  const [discountPct, setDiscountPct] = useState('0');
  const [discount, setDiscount] = useState('0');
  const [paymentMode, setPaymentMode] = useState('FULL'); // 'FULL' | 'INSTALLMENT' | 'MONTHLY'
  const [installmentFreq, setInstallmentFreq] = useState('MONTHLY');
  const [splitPreset, setSplitPreset] = useState('AUTO');
  const [downPayment, setDownPayment] = useState('0');
  const [splitCount, setSplitCount] = useState('3');
  const [firstDueDate, setFirstDueDate] = useState(addMonthsYmd(todayYmd(), 1));
  const [monthlyMonths, setMonthlyMonths] = useState('6');
  const [monthlyFeeInput, setMonthlyFeeInput] = useState('');
  const [monthlyStartDate, setMonthlyStartDate] = useState(todayYmd());
  const [markFirstPaid, setMarkFirstPaid] = useState(true);
  const [customInstallments, setCustomInstallments] = useState([]);
  const [payMethod, setPayMethod] = useState('Cash');
  const [txnRef, setTxnRef] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Collect Installment modal state
  const [collectTarget, setCollectTarget] = useState(null); // { plan, instId, defaultAmt }
  const [collectAmt, setCollectAmt] = useState('');
  const [collectMethod, setCollectMethod] = useState('UPI');
  const [collectRef, setCollectRef] = useState('');
  const [collectRemarks, setCollectRemarks] = useState('');
  const [collecting, setCollecting] = useState(false);

  useEffect(() => {
    if (!selectedStudentId && allStudents.length > 0) {
      setSelectedStudentId(allStudents[0].student_id);
    }
  }, [allStudents, selectedStudentId]);

  const authHeaders = () => ({
    'Content-Type': 'application/json',
    'X-Teacher-Token': teacherToken || '',
  });

  const fetchPlans = useCallback(async () => {
    if (!instituteCode || !teacherToken) return;
    setLoading(true);
    try {
      const res = await fetch(`${serverUrl}/api/institutes/${instituteCode}/billing/plans`, {
        headers: { 'X-Teacher-Token': teacherToken },
      });
      if (res.status === 401) {
        onAuthInvalid && onAuthInvalid();
        return;
      }
      const data = await res.json();
      setPlans(data.plans || []);
      setSummary(data.summary || {});
    } catch (e) {
      Alert.alert('Error', 'Unable to load course billing plans.');
    } finally {
      setLoading(false);
    }
  }, [serverUrl, instituteCode, teacherToken, onAuthInvalid]);

  useEffect(() => {
    fetchPlans();
  }, [fetchPlans]);

  const handleTotalFeeChange = (val) => {
    setTotalFee(val);
    const t = parseFloat(val) || 0;
    const p = Math.max(0, Math.min(99.9, parseFloat(discountPct) || 0));
    const discVal = t > 0 && p > 0 ? Math.round(t * (p / 100) * 100) / 100 : 0;
    setDiscount(discVal > 0 ? String(discVal) : '0');
    const net = Math.max(0, t - discVal);
    const mos = Math.max(1, Math.min(36, parseInt(monthlyMonths || '6', 10) || 6));
    setMonthlyFeeInput(net > 0 ? String(Math.round((net / mos) * 100) / 100) : '');
  };

  const handleMonthlyMonthsChange = (val) => {
    setMonthlyMonths(val);
    const mos = Math.max(1, Math.min(36, parseInt(val || '1', 10) || 1));
    const net = Math.max(0, (parseFloat(totalFee) || 0) - (parseFloat(discount) || 0));
    if (net > 0) {
      setMonthlyFeeInput(String(Math.round((net / mos) * 100) / 100));
    }
  };

  const handleMonthlyFeeRateChange = (val) => {
    setMonthlyFeeInput(val);
    const perMo = Math.max(0, parseFloat(val) || 0);
    const mos = Math.max(1, Math.min(36, parseInt(monthlyMonths || '6', 10) || 6));
    const disc = Math.max(0, parseFloat(discount) || 0);
    const calcTotal = Math.round((perMo * mos + disc) * 100) / 100;
    if (perMo > 0) {
      setTotalFee(String(calcTotal));
      if (disc > 0 && calcTotal > 0) {
        setDiscountPct(String(Math.round((disc / calcTotal) * 10000) / 100));
      }
    }
  };

  const handleDiscountPctChange = (val) => {
    setDiscountPct(val);
    const t = parseFloat(totalFee) || 0;
    const p = Math.max(0, Math.min(99.9, parseFloat(val) || 0));
    setDiscount(t > 0 ? String(Math.round(t * (p / 100) * 100) / 100) : '0');
  };

  const handleDiscountAmtChange = (val) => {
    setDiscount(val);
    const t = parseFloat(totalFee) || 0;
    const a = Math.max(0, parseFloat(val) || 0);
    setDiscountPct(t > 0 ? String(Math.round((a / t) * 10000) / 100) : '0');
  };

  const handleSelectFrequency = (freqKey) => {
    setInstallmentFreq(freqKey);
    const cfg = getFrequencyConfig(freqKey);
    setFirstDueDate(addMonthsYmd(admissionDate || todayYmd(), cfg.stepMonths));
  };

  const rebuildInstallments = useCallback(() => {
    const net = Math.max(0, (parseFloat(totalFee) || 0) - (parseFloat(discount) || 0));
    if (paymentMode === 'MONTHLY') {
      if (net <= 0.01) {
        setCustomInstallments([]);
        return;
      }
      const mos = Math.max(1, Math.min(36, parseInt(monthlyMonths || '6', 10) || 6));
      const perMo = Math.round((net / mos) * 100) / 100;
      const pctEach = Math.round((100 / mos) * 100) / 100;
      const baseStart = monthlyStartDate || admissionDate || todayYmd();
      let acc = 0;
      const rows = Array.from({ length: mos }, (_, i) => {
        const amt = i === mos - 1 ? Math.round((net - acc) * 100) / 100 : perMo;
        acc += amt;
        const due = addMonthsYmd(baseStart, i);
        const dayLabel = i === 0 ? (markFirstPaid ? ' (Month 1 Paid)' : ' (Month 1)') : '';
        return {
          title: `Month ${i + 1}${dayLabel}`,
          pct: String(pctEach),
          amount: amt,
          due_date: due,
        };
      });
      setCustomInstallments(rows);
      return;
    }

    const down = Math.max(0, parseFloat(downPayment) || 0);
    const rem = Math.max(0, net - down);
    if (rem <= 0.01) {
      setCustomInstallments([]);
      return;
    }
    const cfg = getFrequencyConfig(installmentFreq);
    const cnt = Math.max(1, Math.min(24, parseInt(splitCount || '1', 10)));
    const pcts = getPresetPercentages(splitPreset, cnt);
    const adm = admissionDate || todayYmd();
    const secondDate = firstDueDate || addMonthsYmd(adm, cfg.stepMonths);

    let acc = 0;
    const rows = pcts.map((pct, i) => {
      const amt =
        i === pcts.length - 1
          ? Math.round((rem - acc) * 100) / 100
          : Math.round(rem * (pct / 100) * 100) / 100;
      acc += amt;
      const due = i === 0 ? adm : addMonthsYmd(secondDate, (i - 1) * cfg.stepMonths);
      const dayLabel = i === 0 ? (markFirstPaid ? ' (Day 1 Paid)' : ' (Day 1)') : '';
      return {
        title: `Installment ${i + 1}${dayLabel}`,
        pct: String(pct),
        amount: amt,
        due_date: due,
      };
    });
    setCustomInstallments(rows);
  }, [totalFee, discount, downPayment, installmentFreq, splitCount, splitPreset, admissionDate, firstDueDate, markFirstPaid, paymentMode, monthlyMonths, monthlyStartDate]);

  useEffect(() => {
    if (paymentMode === 'INSTALLMENT' || paymentMode === 'MONTHLY') {
      rebuildInstallments();
    }
  }, [paymentMode, rebuildInstallments]);

  const updateInstallmentRow = (idx, field, value) => {
    const net = Math.max(0, (parseFloat(totalFee) || 0) - (parseFloat(discount) || 0));
    const down = Math.max(0, parseFloat(downPayment) || 0);
    const rem = Math.max(0, net - down);
    setCustomInstallments((prev) =>
      prev.map((row, i) => {
        if (i !== idx) return row;
        if (field === 'pct') {
          const p = Math.max(0, Math.min(100, parseFloat(value) || 0));
          return { ...row, pct: value, amount: Math.round(rem * (p / 100) * 100) / 100 };
        }
        if (field === 'amount') {
          return { ...row, amount: parseFloat(value) || 0 };
        }
        return { ...row, [field]: value };
      })
    );
  };

  const handleCreatePlan = async () => {
    if (!selectedStudentId) {
      Alert.alert('Required', 'Select a student first.');
      return;
    }
    if (!courseName.trim() || !(parseFloat(totalFee) > 0)) {
      Alert.alert('Required', 'Enter Course Name and Total Fee.');
      return;
    }
    setSubmitting(true);
    try {
      const isSchedule = paymentMode === 'INSTALLMENT' || paymentMode === 'MONTHLY';
      const body = {
        student_id: selectedStudentId,
        course_name: courseName.trim(),
        admission_date: admissionDate || todayYmd(),
        total_fee: parseFloat(totalFee),
        discount: parseFloat(discount || '0'),
        discount_pct: parseFloat(discountPct || '0'),
        payment_mode: paymentMode,
        down_payment: paymentMode === 'INSTALLMENT' ? parseFloat(downPayment || '0') : 0,
        mark_first_paid: isSchedule ? markFirstPaid : false,
        monthly_months: paymentMode === 'MONTHLY' ? (parseInt(monthlyMonths || '6', 10) || 6) : null,
        first_charge_date: paymentMode === 'MONTHLY' ? (monthlyStartDate || admissionDate || todayYmd()) : null,
        payment_method: payMethod,
        transaction_ref: txnRef.trim() || null,
        notes: paymentMode === 'MONTHLY' ? 'Monthly Payment System' : null,
        installments: isSchedule
          ? customInstallments.map((r) => ({
              title: r.title,
              amount: Number(r.amount),
              due_date: r.due_date,
            }))
          : null,
      };
      let res = await fetch(`${serverUrl}/api/institutes/${instituteCode}/billing/plans`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify(body),
      });
      let data = await res.json();
      // Backward-compatible fallback when backend hasn't been redeployed yet
      if (
        !res.ok &&
        paymentMode === 'MONTHLY' &&
        String(data?.detail || '').toLowerCase().includes('must be full or installment')
      ) {
        const compatBody = { ...body, payment_mode: 'INSTALLMENT', notes: 'Monthly Payment System' };
        res = await fetch(`${serverUrl}/api/institutes/${instituteCode}/billing/plans`, {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify(compatBody),
        });
        data = await res.json();
      }
      if (!res.ok) throw new Error(data.detail || 'Failed to create course plan');
      setShowCreateForm(false);
      setCourseName('');
      setTotalFee('');
      setDiscount('0');
      setDiscountPct('0');
      setDownPayment('0');
      setTxnRef('');
      await fetchPlans();
      Alert.alert('Saved', 'Course billing plan created and admission payslip generated.');
    } catch (e) {
      Alert.alert('Error', e.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCollectPayment = async () => {
    if (!collectTarget) return;
    const amt = parseFloat(collectAmt);
    if (!(amt > 0)) {
      Alert.alert('Invalid', 'Enter payment amount greater than 0.');
      return;
    }
    setCollecting(true);
    try {
      const res = await fetch(
        `${serverUrl}/api/institutes/${instituteCode}/billing/plans/${collectTarget.plan.id}/pay`,
        {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({
            amount_paid: amt,
            installment_id: collectTarget.instId || null,
            payment_method: collectMethod,
            transaction_ref: collectRef.trim() || null,
            payment_date: todayYmd(),
            remarks: collectRemarks.trim() || null,
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'Payment failed');
      setCollectTarget(null);
      setCollectRef('');
      setCollectRemarks('');
      await fetchPlans();
      Alert.alert(
        data.paid_in_full ? 'Full Fee Completed!' : 'Payment Recorded',
        `Receipt ${data.receipt_no} generated and parent notified.`
      );
    } catch (e) {
      Alert.alert('Error', e.message);
    } finally {
      setCollecting(false);
    }
  };

  const handleRunReminders = async () => {
    try {
      const res = await fetch(`${serverUrl}/api/institutes/${instituteCode}/billing/reminders/run`, {
        method: 'POST',
        headers: { 'X-Teacher-Token': teacherToken },
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.detail || 'Failed');
      Alert.alert(
        'Fee Reminders Checked',
        `15-day reminders: ${d.sent_15d}\n3-day reminders: ${d.sent_3d}\nDue-today reminders: ${d.sent_due}`
      );
      fetchPlans();
    } catch (e) {
      Alert.alert('Error', e.message);
    }
  };

  const handleDeletePlan = (plan) => {
    Alert.alert(
      'Delete Billing Plan?',
      `Remove course plan "${plan.course_name}" for ${plan.student_name}?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            const res = await fetch(
              `${serverUrl}/api/institutes/${instituteCode}/billing/plans/${plan.id}`,
              { method: 'DELETE', headers: { 'X-Teacher-Token': teacherToken } }
            );
            if (res.ok) fetchPlans();
          },
        },
      ]
    );
  };

  const openReceiptPdf = async (plan, receipt) => {
    const path =
      receipt.pdf_url ||
      `/api/institutes/${instituteCode}/billing/plans/${plan.id}/receipts/${receipt.id}/pdf`;
    const url = `${serverUrl}${path}`;
    try {
      await downloadAndOpenMaskedDocument({
        url,
        fileName: `Receipt_${receipt.receipt_no || receipt.id}.pdf`,
        title: `Fee Receipt • ${receipt.receipt_no || ''}`,
        headers: { 'X-Teacher-Token': teacherToken || '' },
      });
    } catch (e) {
      Alert.alert('PDF Error', e?.message || 'Could not open PDF viewer on this device.');
    }
  };

  const selectedStudentObj = (allStudents || []).find(
    (s) => String(s.student_id) === String(selectedStudentId)
  );

  const courseDropdownOptions = (() => {
    const opts = [];
    const seen = new Set();
    (instituteClasses || []).forEach((cls) => {
      const n = (cls.name || '').trim();
      if (!n || seen.has(n.toLowerCase())) return;
      seen.add(n.toLowerCase());
      opts.push({
        value: n,
        label: n,
        subLabel: cls.description
          ? `${cls.description} (${cls.student_count || 0} students)`
          : `${cls.student_count || 0} enrolled students`,
      });
    });
    (plans || []).forEach((p) => {
      const n = (p.course_name || '').trim();
      if (!n || seen.has(n.toLowerCase())) return;
      seen.add(n.toLowerCase());
      opts.push({
        value: n,
        label: n,
        subLabel: 'Previously billed course',
      });
    });
    opts.push({
      value: '__CUSTOM__',
      label: '+ Custom Course Name (Type Manually)',
      subLabel: 'Enter any custom batch or program title',
    });
    return opts;
  })();

  return (
    <ScrollView
      contentContainerStyle={styles.scrollContent}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await fetchPlans();
            setRefreshing(false);
          }}
          colors={['#4F46E5']}
        />
      }
    >
      <BrandingHeaderStrip
        serverUrl={serverUrl}
        instituteMeta={instituteMeta}
        onEditBranding={onEditBranding}
      />

      {/* KPI Summary with Animated Counters & Collection Bar */}
      <AnimatedEntrance delay={40}>
        <View style={styles.kpiRow}>
          <View style={styles.kpiBox}>
            <Text style={styles.kpiLbl}>BILLED</Text>
            <AnimatedCounter value={Number(summary.total_billed || 0)} prefix="₹" style={styles.kpiVal} />
          </View>
          <View style={styles.kpiBox}>
            <Text style={styles.kpiLbl}>COLLECTED</Text>
            <AnimatedCounter
              value={Number(summary.total_collected || 0)}
              prefix="₹"
              style={[styles.kpiVal, { color: '#059669' }]}
            />
          </View>
          <View style={styles.kpiBox}>
            <Text style={styles.kpiLbl}>PENDING</Text>
            <AnimatedCounter
              value={Number(summary.total_pending || 0)}
              prefix="₹"
              style={[styles.kpiVal, { color: '#DC2626' }]}
            />
          </View>
        </View>
        {(Number(summary.total_billed || 0) > 0) && (
          <View style={{ marginBottom: 12 }}>
            <AnimatedProgressBar
              percent={(Number(summary.total_collected || 0) / Math.max(1, Number(summary.total_billed || 1))) * 100}
              color="#059669"
              trackColor="#E2E8F0"
              height={6}
            />
          </View>
        )}
      </AnimatedEntrance>

      <View style={styles.actionRow}>
        <TouchableOpacity
          style={[styles.primaryBtn, { flex: 1 }]}
          onPress={() => setShowCreateForm(!showCreateForm)}
        >
          <Text style={styles.primaryBtnText}>
            {showCreateForm ? 'Hide Admission Form' : '+ New Course / Admission Bill'}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.amberBtn} onPress={handleRunReminders}>
          <Text style={styles.amberBtnText}>
            Reminders ({summary.due_soon_count || 0})
          </Text>
        </TouchableOpacity>
      </View>

      {showCreateForm && (
        <View style={styles.formCard}>
          <Text style={styles.cardHeading}>Admission Course Billing</Text>
          <SearchableSelector
            label="ENROLLMENT NO / STUDENT *"
            placeholder="Select Student Enrollment No..."
            searchPlaceholder="Search by Enrollment # or Student Name..."
            selectedValue={selectedStudentId}
            valueLabel={
              selectedStudentObj
                ? `#${selectedStudentObj.student_id} • ${selectedStudentObj.name}${selectedStudentObj.grade ? ` (${selectedStudentObj.grade})` : ''}`
                : ''
            }
            options={allStudents.map((s) => ({
              value: s.student_id,
              label: `#${s.student_id} • ${s.name}`,
              subLabel: `${s.grade || 'General'} • Parent: ${s.parent_phone || '-'}`,
            }))}
            onSelect={(sid) => {
              setSelectedStudentId(sid);
              const matched = allStudents.find((x) => String(x.student_id) === String(sid));
              if (matched?.grade) {
                setCourseSelection(matched.grade);
                setCourseName(matched.grade);
              }
            }}
          />

          <SearchableSelector
            label="COURSE NAME *"
            placeholder="Select Course / Class Name..."
            searchPlaceholder="Search course or class..."
            selectedValue={courseSelection}
            valueLabel={
              courseSelection === '__CUSTOM__'
                ? courseName || 'Custom Course Name'
                : courseName
            }
            options={courseDropdownOptions}
            onSelect={(val) => {
              if (val === '__CUSTOM__') {
                setCourseSelection('__CUSTOM__');
                setCourseName('');
              } else {
                setCourseSelection(val);
                setCourseName(val);
              }
            }}
          />

          {(courseSelection === '__CUSTOM__' || courseDropdownOptions.length <= 1) && (
            <TextInput
              style={styles.input}
              placeholder="Enter custom course name (e.g. JEE Target 2026)"
              value={courseName}
              onChangeText={setCourseName}
            />
          )}

          <View style={styles.twoCol}>
            <View style={{ flex: 1 }}>
              <Text style={styles.fieldLbl}>TOTAL FEE (₹) *</Text>
              <TextInput
                style={styles.input}
                keyboardType="numeric"
                placeholder="100000"
                value={totalFee}
                onChangeText={handleTotalFeeChange}
              />
            </View>
            <View style={{ flex: 0.85 }}>
              <Text style={styles.fieldLbl}>SPECIAL DISC (%)</Text>
              <TextInput
                style={[styles.input, { borderColor: '#818CF8', backgroundColor: '#EEF2FF', fontWeight: '800', color: '#3730A3' }]}
                keyboardType="numeric"
                placeholder="20"
                value={discountPct}
                onChangeText={handleDiscountPctChange}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.fieldLbl}>DISCOUNT (₹)</Text>
              <TextInput
                style={styles.input}
                keyboardType="numeric"
                placeholder="0"
                value={discount}
                onChangeText={handleDiscountAmtChange}
              />
            </View>
          </View>
          <View style={{ backgroundColor: '#ECFDF5', borderWidth: 1, borderColor: '#A7F3D0', borderRadius: 10, paddingHorizontal: 10, paddingVertical: 7, marginBottom: 10, flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text style={{ fontSize: 11, fontWeight: '800', color: '#065F46' }}>Net Payable After Discount</Text>
            <Text style={{ fontSize: 12, fontWeight: '900', color: '#047857' }}>
              ₹{Math.max(0, (parseFloat(totalFee) || 0) - (parseFloat(discount) || 0)).toLocaleString()}
            </Text>
          </View>

          <Text style={styles.fieldLbl}>PAYMENT MODE</Text>
          <View style={[styles.twoCol, { marginBottom: 10, flexWrap: 'wrap' }]}>
            {[
              { key: 'FULL', label: 'Full Payment' },
              { key: 'INSTALLMENT', label: 'Installments' },
              { key: 'MONTHLY', label: 'Monthly Payment System' },
            ].map((m) => (
              <TouchableOpacity
                key={m.key}
                onPress={() => {
                  setPaymentMode(m.key);
                  if (m.key === 'MONTHLY') {
                    const net = Math.max(0, (parseFloat(totalFee) || 0) - (parseFloat(discount) || 0));
                    const mos = Math.max(1, Math.min(36, parseInt(monthlyMonths || '6', 10) || 6));
                    if (net > 0) setMonthlyFeeInput(String(Math.round((net / mos) * 100) / 100));
                  }
                }}
                style={[styles.modeBtn, paymentMode === m.key && styles.modeBtnActive, m.key === 'MONTHLY' && { minWidth: '100%', flex: 0 }]}
              >
                <Text style={[styles.modeBtnText, paymentMode === m.key && styles.modeBtnTextActive]}>
                  {m.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          {paymentMode === 'MONTHLY' && (
            <View style={[styles.subBox, { backgroundColor: '#EEF2FF', borderColor: '#C7D2FE' }]}>
              <Text style={[styles.fieldLbl, { color: '#3730A3', marginBottom: 6 }]}>
                MONTHLY PAYMENT SYSTEM
              </Text>
              <View style={{ flexDirection: 'row', gap: 6, marginBottom: 8 }}>
                {['3', '6', '12'].map((mo) => (
                  <TouchableOpacity
                    key={mo}
                    onPress={() => handleMonthlyMonthsChange(mo)}
                    style={[styles.chip, monthlyMonths === mo && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, monthlyMonths === mo && styles.chipTextActive]}>
                      {mo} Months
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
              <View style={styles.twoCol}>
                <View style={{ flex: 0.9 }}>
                  <Text style={styles.fieldLbl}>NO. OF MONTHS</Text>
                  <TextInput
                    style={styles.input}
                    keyboardType="numeric"
                    value={monthlyMonths}
                    onChangeText={handleMonthlyMonthsChange}
                  />
                </View>
                <View style={{ flex: 1.2 }}>
                  <Text style={styles.fieldLbl}>MONTHLY FEE (₹)</Text>
                  <TextInput
                    style={[styles.input, { fontWeight: '800', color: '#3730A3' }]}
                    keyboardType="numeric"
                    placeholder="5000"
                    value={monthlyFeeInput}
                    onChangeText={handleMonthlyFeeRateChange}
                  />
                </View>
                <View style={{ flex: 1.2 }}>
                  <Text style={styles.fieldLbl}>START DATE</Text>
                  <TextInput
                    style={styles.input}
                    value={monthlyStartDate}
                    onChangeText={setMonthlyStartDate}
                  />
                </View>
              </View>

              <TouchableOpacity
                onPress={() => setMarkFirstPaid(!markFirstPaid)}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                  backgroundColor: markFirstPaid ? '#ECFDF5' : '#FFFFFF',
                  borderWidth: 1,
                  borderColor: markFirstPaid ? '#6EE7B7' : '#CBD5E1',
                  borderRadius: 10,
                  padding: 8,
                  marginBottom: 8,
                }}
              >
                <Text style={{ fontSize: 13, fontWeight: '900', color: markFirstPaid ? '#059669' : '#64748B' }}>
                  {markFirstPaid ? '☑' : '☐'}
                </Text>
                <Text style={{ flex: 1, fontSize: 11, fontWeight: '800', color: '#065F46' }}>
                  Collect Month 1 Today &amp; Generate Receipt
                </Text>
              </TouchableOpacity>

              {customInstallments.length > 0 && (
                <View style={{ gap: 6 }}>
                  <Text style={styles.fieldLbl}>
                    MONTHLY SCHEDULE PREVIEW ({customInstallments.length} MONTHS)
                  </Text>
                  {customInstallments.slice(0, 12).map((row, idx) => (
                    <View
                      key={idx}
                      style={{
                        backgroundColor: '#FFFFFF',
                        borderWidth: 1,
                        borderColor: '#E2E8F0',
                        borderRadius: 10,
                        padding: 8,
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                      }}
                    >
                      <Text style={{ fontSize: 11, fontWeight: '800', color: '#0F172A', flex: 1 }}>
                        {row.title}
                      </Text>
                      <TextInput
                        style={[styles.input, { marginBottom: 0, paddingVertical: 4, fontSize: 11, width: 96 }]}
                        value={row.due_date}
                        onChangeText={(v) => updateInstallmentRow(idx, 'due_date', v)}
                      />
                      <Text style={{ fontSize: 12, fontWeight: '900', color: '#4F46E5' }}>
                        ₹{Number(row.amount).toLocaleString()}
                      </Text>
                    </View>
                  ))}
                  {customInstallments.length > 12 && (
                    <Text style={{ fontSize: 11, color: '#4F46E5', fontWeight: '700' }}>
                      + {customInstallments.length - 12} more monthly charges included automatically
                    </Text>
                  )}
                </View>
              )}
            </View>
          )}

          {paymentMode === 'INSTALLMENT' && (
            <View style={styles.subBox}>
              <SearchableSelector
                label="INSTALLMENT % DIVISION DROPDOWN"
                placeholder="Select split..."
                selectedValue={splitPreset}
                valueLabel={(BILL_SPLIT_PRESETS.find((x) => x.key === splitPreset) || {}).label}
                options={BILL_SPLIT_PRESETS.map((p) => ({ value: p.key, label: p.label }))}
                onSelect={(val) => {
                  setSplitPreset(val);
                  const found = BILL_SPLIT_PRESETS.find((x) => x.key === val);
                  if (found && Array.isArray(found.pcts)) {
                    setSplitCount(String(found.pcts.length));
                  }
                }}
              />

              <Text style={styles.fieldLbl}>INSTALLMENT FREQUENCY</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
                {INSTALLMENT_FREQUENCIES.map((freq) => {
                  const active = installmentFreq === freq.key;
                  return (
                    <TouchableOpacity
                      key={freq.key}
                      style={[styles.chip, active && styles.chipActive]}
                      onPress={() => handleSelectFrequency(freq.key)}
                    >
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>
                        {freq.label} ({freq.subtitle})
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              <View style={styles.twoCol}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.fieldLbl}>NO. INSTALLMENTS</Text>
                  <TextInput
                    style={styles.input}
                    keyboardType="numeric"
                    value={splitCount}
                    onChangeText={(v) => {
                      setSplitCount(v);
                      if (BILL_SPLIT_PRESETS.find((x) => x.key === splitPreset)?.pcts) {
                        setSplitPreset('AUTO');
                      }
                    }}
                  />
                </View>
                <View style={{ flex: 1.2 }}>
                  <Text style={styles.fieldLbl}>2ND INST. DUE DATE</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="2027-01-19"
                    value={firstDueDate}
                    onChangeText={setFirstDueDate}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.fieldLbl}>EXTRA UPFRONT (₹)</Text>
                  <TextInput
                    style={styles.input}
                    keyboardType="numeric"
                    value={downPayment}
                    onChangeText={setDownPayment}
                  />
                </View>
              </View>

              <TouchableOpacity
                onPress={() => setMarkFirstPaid(!markFirstPaid)}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                  backgroundColor: markFirstPaid ? '#ECFDF5' : '#FFFFFF',
                  borderWidth: 1,
                  borderColor: markFirstPaid ? '#6EE7B7' : '#CBD5E1',
                  borderRadius: 10,
                  padding: 8,
                  marginBottom: 8,
                }}
              >
                <Text style={{ fontSize: 13, fontWeight: '900', color: markFirstPaid ? '#059669' : '#64748B' }}>
                  {markFirstPaid ? '☑' : '☐'}
                </Text>
                <Text style={{ flex: 1, fontSize: 11, fontWeight: '800', color: '#065F46' }}>
                  Day 1 Payment: Mark 1st Installment PAID Today & Generate Receipt
                </Text>
              </TouchableOpacity>

              {customInstallments.length === 0 ? (
                <Text style={{ fontSize: 11, color: '#059669', fontWeight: '700' }}>
                  Enter total fee above upfront amount to configure installments.
                </Text>
              ) : (
                <View style={{ marginTop: 4, gap: 6 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <Text style={styles.fieldLbl}>CUSTOMIZE % &amp; CHARGE DATE PER INSTALLMENT</Text>
                    <Text style={{ fontSize: 10, fontWeight: '900', color: '#4F46E5' }}>
                      {Math.round(customInstallments.reduce((s, r) => s + (parseFloat(r.pct) || 0), 0) * 10) / 10}%
                    </Text>
                  </View>
                  {customInstallments.map((row, idx) => (
                    <View
                      key={idx}
                      style={{
                        backgroundColor: '#FFFFFF',
                        borderWidth: 1,
                        borderColor: '#E2E8F0',
                        borderRadius: 10,
                        padding: 8,
                        gap: 6,
                      }}
                    >
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                        <Text style={{ fontSize: 11, fontWeight: '800', color: '#0F172A' }}>{row.title}</Text>
                        <Text style={{ fontSize: 12, fontWeight: '900', color: '#4F46E5' }}>
                          ₹{Number(row.amount).toLocaleString()}
                        </Text>
                      </View>
                      <View style={{ flexDirection: 'row', gap: 6 }}>
                        <View style={{ flex: 0.7 }}>
                          <Text style={{ fontSize: 9, fontWeight: '700', color: '#64748B' }}>% SHARE</Text>
                          <TextInput
                            style={[styles.input, { marginBottom: 0, paddingVertical: 5, fontSize: 12, fontWeight: '800' }]}
                            keyboardType="numeric"
                            value={String(row.pct)}
                            onChangeText={(v) => updateInstallmentRow(idx, 'pct', v)}
                          />
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={{ fontSize: 9, fontWeight: '700', color: '#64748B' }}>AMOUNT (₹)</Text>
                          <TextInput
                            style={[styles.input, { marginBottom: 0, paddingVertical: 5, fontSize: 12, fontWeight: '700' }]}
                            keyboardType="numeric"
                            value={String(row.amount)}
                            onChangeText={(v) => updateInstallmentRow(idx, 'amount', v)}
                          />
                        </View>
                        <View style={{ flex: 1.3 }}>
                          <Text style={{ fontSize: 9, fontWeight: '700', color: '#64748B' }}>DUE / CHARGE DATE</Text>
                          <TextInput
                            style={[styles.input, { marginBottom: 0, paddingVertical: 5, fontSize: 11 }]}
                            value={row.due_date}
                            onChangeText={(v) => updateInstallmentRow(idx, 'due_date', v)}
                          />
                        </View>
                      </View>
                    </View>
                  ))}
                </View>
              )}
            </View>
          )}

          <Text style={styles.fieldLbl}>PAYMENT METHOD & REF</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
            {['Cash', 'UPI', 'Bank Transfer', 'Card'].map((m) => (
              <TouchableOpacity
                key={m}
                onPress={() => setPayMethod(m)}
                style={[styles.chip, payMethod === m && styles.chipActive]}
              >
                <Text style={[styles.chipText, payMethod === m && styles.chipTextActive]}>{m}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <TextInput
            style={styles.input}
            placeholder="Transaction / UTR Ref (optional)"
            value={txnRef}
            onChangeText={setTxnRef}
          />
          <TextInput
            style={styles.input}
            placeholder="Admission Date (YYYY-MM-DD)"
            value={admissionDate}
            onChangeText={setAdmissionDate}
          />

          <TouchableOpacity
            style={styles.successBtn}
            onPress={handleCreatePlan}
            disabled={submitting}
          >
            <Text style={styles.primaryBtnText}>
              {submitting ? 'Generating...' : 'Save Plan & Generate Payslip'}
            </Text>
          </TouchableOpacity>
        </View>
      )}

      {loading && plans.length === 0 ? (
        <SkeletonCardList count={3} />
      ) : plans.length === 0 ? (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyTitle}>No Course Billing Yet</Text>
          <Text style={styles.emptySub}>
            Other institutes that do not use billing see zero fee UI in their parent app.
          </Text>
        </View>
      ) : (
        plans.map((p) => (
          <View key={p.id} style={styles.itemCard}>
            <View style={styles.itemHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.itemTitle}>
                  {p.student_name} (#{p.student_id})
                </Text>
                <Text style={styles.itemSub}>
                  {p.course_name} • Net ₹{Number(p.net_fee).toLocaleString()} • Paid ₹
                  {Number(p.total_paid).toLocaleString()}
                </Text>
                {(p.payment_mode === 'MONTHLY' || (p.notes || '').includes('Monthly Payment System')) && (
                  <View style={{ alignSelf: 'flex-start', marginTop: 4, backgroundColor: '#EEF2FF', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 99 }}>
                    <Text style={{ fontSize: 10, fontWeight: '800', color: '#4338CA' }}>
                      Monthly Payment System
                    </Text>
                  </View>
                )}
              </View>
              <View
                style={[
                  styles.badge,
                  { backgroundColor: p.paid_in_full ? '#DCFCE7' : '#FEF3C7' },
                ]}
              >
                <Text
                  style={{
                    fontSize: 10,
                    fontWeight: '800',
                    color: p.paid_in_full ? '#166534' : '#92400E',
                  }}
                >
                  {p.paid_in_full ? 'FULL PAID' : `DUE ₹${Number(p.balance_due).toLocaleString()}`}
                </Text>
              </View>
            </View>

            {(p.installments || []).map((inst) => (
              <View key={inst.id} style={styles.instRow}>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 12, fontWeight: '700', color: '#1E293B' }}>
                    {inst.title} • ₹{Number(inst.amount).toLocaleString()}
                  </Text>
                  <Text style={{ fontSize: 11, color: '#64748B' }}>
                    Due: {inst.due_date}
                    {inst.status !== 'PAID' && inst.days_remaining <= 15
                      ? ` (${inst.days_remaining <= 0 ? 'Due Today!' : `${inst.days_remaining}d left`})`
                      : ''}
                  </Text>
                </View>
                {inst.status === 'PAID' ? (
                  <Text style={{ fontSize: 11, fontWeight: '800', color: '#059669' }}>PAID</Text>
                ) : (
                  <TouchableOpacity
                    style={styles.miniPayBtn}
                    onPress={() => {
                      setCollectTarget({
                        plan: p,
                        instId: inst.id,
                        defaultAmt: inst.remaining_amount,
                      });
                      setCollectAmt(String(inst.remaining_amount));
                    }}
                  >
                    <Text style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '800' }}>Pay</Text>
                  </TouchableOpacity>
                )}
              </View>
            ))}

            {(p.receipts || []).length > 0 && (
              <View style={{ marginTop: 8, gap: 6 }}>
                {p.receipts.map((r) => (
                  <View key={r.id} style={styles.receiptActionBar}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.receiptChipText}>
                        {r.receipt_no} • ₹{Number(r.amount_paid).toLocaleString()}
                      </Text>
                      <Text style={{ fontSize: 10, color: '#64748B' }}>
                        {r.payment_date} • {r.payment_method}
                      </Text>
                    </View>
                    <TouchableOpacity
                      style={styles.pdfBtnSmall}
                      onPress={() => openReceiptPdf(p, r)}
                    >
                      <Text style={styles.pdfBtnSmallTxt}>Download PDF</Text>
                    </TouchableOpacity>
                  </View>
                ))}
              </View>
            )}

            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
              {!p.paid_in_full && (
                <TouchableOpacity
                  style={styles.miniGreenBtn}
                  onPress={() => {
                    setCollectTarget({ plan: p, instId: null, defaultAmt: p.balance_due });
                    setCollectAmt(String(p.balance_due));
                  }}
                >
                  <Text style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '800' }}>
                    + Record Payment
                  </Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity style={styles.miniDelBtn} onPress={() => handleDeletePlan(p)}>
                <Text style={{ color: '#DC2626', fontSize: 11, fontWeight: '800' }}>Delete</Text>
              </TouchableOpacity>
            </View>
          </View>
        ))
      )}

      {/* Collect Payment Modal */}
      <Modal
        visible={!!collectTarget}
        transparent
        animationType="fade"
        onRequestClose={() => setCollectTarget(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.cardHeading}>Record Installment Payment</Text>
            <Text style={[styles.itemSub, { marginBottom: 10 }]}>
              {collectTarget?.plan?.student_name} • {collectTarget?.plan?.course_name}
            </Text>
            <Text style={styles.fieldLbl}>AMOUNT (₹)</Text>
            <TextInput
              style={styles.input}
              keyboardType="numeric"
              value={collectAmt}
              onChangeText={setCollectAmt}
            />
            <Text style={styles.fieldLbl}>METHOD</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
              {['UPI', 'Cash', 'Bank Transfer', 'Card'].map((m) => (
                <TouchableOpacity
                  key={m}
                  onPress={() => setCollectMethod(m)}
                  style={[styles.chip, collectMethod === m && styles.chipActive]}
                >
                  <Text style={[styles.chipText, collectMethod === m && styles.chipTextActive]}>
                    {m}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            <TextInput
              style={styles.input}
              placeholder="UTR / Reference No (optional)"
              value={collectRef}
              onChangeText={setCollectRef}
            />
            <TextInput
              style={styles.input}
              placeholder="Remarks (optional)"
              value={collectRemarks}
              onChangeText={setCollectRemarks}
            />
            <View style={styles.twoCol}>
              <TouchableOpacity
                style={[styles.secondaryBtn, { flex: 1 }]}
                onPress={() => setCollectTarget(null)}
              >
                <Text style={{ fontWeight: '800', color: '#475569' }}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.successBtn, { flex: 1 }]}
                onPress={handleCollectPayment}
                disabled={collecting}
              >
                <Text style={styles.primaryBtnText}>
                  {collecting ? 'Saving...' : 'Confirm & Receipt'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

// =====================================================================
// 2. TEACHER FACULTY PAYSLIP SCREEN (PAYROLL ADMIN PROTECTED)
// =====================================================================
export function TeacherPayrollScreen({
  serverUrl,
  instituteCode,
  instituteName,
  instituteMeta,
  teacherToken,
  teachersList,
  onEditBranding,
  onAuthInvalid,
}) {
  const [payslips, setPayslips] = useState([]);
  const [facultiesRoster, setFacultiesRoster] = useState([]);
  const [summary, setSummary] = useState({});
  const [canGenerate, setCanGenerate] = useState(false);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [showForm, setShowForm] = useState(false);

  const [selectedTeacherId, setSelectedTeacherId] = useState(teachersList[0]?.id || null);
  const [payMonth, setPayMonth] = useState(todayYmd().slice(0, 7));
  const [baseSalary, setBaseSalary] = useState('');
  const [hra, setHra] = useState('0');
  const [allowances, setAllowances] = useState('0');
  const [bonus, setBonus] = useState('0');
  const [tdsDeduction, setTdsDeduction] = useState('0');
  const [otherDeductions, setOtherDeductions] = useState('0');
  const [payStatus, setPayStatus] = useState('PAID');
  const [payMethod, setPayMethod] = useState('Bank Transfer');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const applyPredefinedSalary = useCallback((teacherObj) => {
    if (!teacherObj) return;
    setBaseSalary(String(teacherObj.basic_salary || 0));
    setHra(String(teacherObj.hra || 0));
    setAllowances(String(teacherObj.other_allowances || 0));
    setTdsDeduction(String(teacherObj.tds_deduction || 0));
    setOtherDeductions(String(teacherObj.other_deductions || 0));
  }, []);

  useEffect(() => {
    const src = facultiesRoster.length > 0 ? facultiesRoster : teachersList;
    if (!selectedTeacherId && src.length > 0) {
      setSelectedTeacherId(src[0].id);
      applyPredefinedSalary(src[0]);
    }
  }, [facultiesRoster, teachersList, selectedTeacherId, applyPredefinedSalary]);

  const fetchPayslips = useCallback(async () => {
    if (!instituteCode || !teacherToken) return;
    setLoading(true);
    try {
      const res = await fetch(`${serverUrl}/api/institutes/${instituteCode}/faculty-payslips`, {
        headers: { 'X-Teacher-Token': teacherToken },
      });
      if (res.status === 401) {
        onAuthInvalid && onAuthInvalid();
        return;
      }
      const data = await res.json();
      setCanGenerate(!!data.can_generate);
      setPayslips(data.payslips || []);
      if (Array.isArray(data.faculties)) setFacultiesRoster(data.faculties);
      setSummary(data.summary || {});
    } catch (e) {
      Alert.alert('Error', 'Unable to load faculty payslips.');
    } finally {
      setLoading(false);
    }
  }, [serverUrl, instituteCode, teacherToken, onAuthInvalid]);

  useEffect(() => {
    fetchPayslips();
  }, [fetchPayslips]);

  const handleQuickPay = async (faculty) => {
    try {
      const res = await fetch(`${serverUrl}/api/institutes/${instituteCode}/faculty-payslips/quick-pay`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Teacher-Token': teacherToken,
        },
        body: JSON.stringify({
          teacher_id: Number(faculty.id),
          pay_month: payMonth.trim() || todayYmd().slice(0, 7),
          payment_method: payMethod,
          payment_date: todayYmd(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'Quick pay failed');
      await fetchPayslips();
      Alert.alert('Paid & Payslip Issued', `${data.payslip?.payslip_no} generated and visible in ${faculty.name}'s account.`);
    } catch (e) {
      Alert.alert('Error', e.message);
    }
  };

  const handleGenerate = async () => {
    if (!selectedTeacherId || baseSalary === '') {
      Alert.alert('Required', 'Select faculty member and enter Base Salary.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch(`${serverUrl}/api/institutes/${instituteCode}/faculty-payslips`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Teacher-Token': teacherToken,
        },
        body: JSON.stringify({
          teacher_id: Number(selectedTeacherId),
          pay_month: payMonth.trim() || todayYmd().slice(0, 7),
          base_salary: parseFloat(baseSalary || '0'),
          hra: parseFloat(hra || '0'),
          allowances: parseFloat(allowances || '0'),
          bonus: parseFloat(bonus || '0'),
          tds_deduction: parseFloat(tdsDeduction || '0'),
          other_deductions: parseFloat(otherDeductions || '0'),
          payment_status: payStatus,
          payment_method: payMethod,
          payment_date: todayYmd(),
          notes: notes.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'Failed to issue payslip');
      setShowForm(false);
      setNotes('');
      await fetchPayslips();
      Alert.alert('Payslip Issued', `Salary slip ${data.payslip?.payslip_no} generated.`);
    } catch (e) {
      Alert.alert('Error', e.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleMarkPaid = async (slipId) => {
    const res = await fetch(
      `${serverUrl}/api/institutes/${instituteCode}/faculty-payslips/${slipId}`,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'X-Teacher-Token': teacherToken,
        },
        body: JSON.stringify({ payment_status: 'PAID', payment_date: todayYmd() }),
      }
    );
    if (res.ok) fetchPayslips();
  };

  const handleDeleteSlip = (slip) => {
    Alert.alert('Delete Payslip?', `Remove ${slip.payslip_no} (${slip.teacher_name})?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          const res = await fetch(
            `${serverUrl}/api/institutes/${instituteCode}/faculty-payslips/${slip.id}`,
            { method: 'DELETE', headers: { 'X-Teacher-Token': teacherToken } }
          );
          if (res.ok) fetchPayslips();
        },
      },
    ]);
  };

  const openPayslipPdf = async (p) => {
    const path = p.pdf_url || `/api/institutes/${instituteCode}/faculty-payslips/${p.id}/pdf`;
    const url = `${serverUrl}${path}`;
    try {
      await downloadAndOpenMaskedDocument({
        url,
        fileName: `Payslip_${p.payslip_no || p.id}.pdf`,
        title: `Salary Slip • ${p.payslip_no || p.pay_month || ''}`,
        headers: { 'X-Teacher-Token': teacherToken || '' },
      });
    } catch (e) {
      Alert.alert('PDF Error', e?.message || 'Could not open PDF viewer on this device.');
    }
  };

  const selectedFacultyObj = (teachersList || []).find(
    (t) => Number(t.id) === Number(selectedTeacherId)
  );

  return (
    <ScrollView
      contentContainerStyle={styles.scrollContent}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await fetchPayslips();
            setRefreshing(false);
          }}
          colors={['#059669']}
        />
      }
    >
      <BrandingHeaderStrip
        serverUrl={serverUrl}
        instituteMeta={instituteMeta}
        onEditBranding={onEditBranding}
      />

      <View
        style={[
          styles.authBanner,
          { backgroundColor: canGenerate ? '#FEF3C7' : '#F1F5F9', borderColor: canGenerate ? '#FCD34D' : '#CBD5E1' },
        ]}
      >
        <Text style={{ fontSize: 12, fontWeight: '800', color: canGenerate ? '#92400E' : '#334155' }}>
          {canGenerate
            ? 'Device-Verified Payroll Admin: Authorized to issue & track all faculty payslips'
            : 'Faculty Self-View: Only the Super Admin-assigned teacher (with OTP/Device Lock) can generate payslips.'}
        </Text>
      </View>

      <View style={styles.kpiRow}>
        <View style={styles.kpiBox}>
          <Text style={styles.kpiLbl}>TOTAL PAYROLL</Text>
          <Text style={styles.kpiVal}>₹{Number(summary.total_payroll || 0).toLocaleString()}</Text>
        </View>
        <View style={styles.kpiBox}>
          <Text style={styles.kpiLbl}>PAID</Text>
          <Text style={[styles.kpiVal, { color: '#059669' }]}>
            ₹{Number(summary.paid_total || 0).toLocaleString()}
          </Text>
        </View>
        <View style={styles.kpiBox}>
          <Text style={styles.kpiLbl}>PENDING</Text>
          <Text style={[styles.kpiVal, { color: '#D97706' }]}>
            ₹{Number(summary.pending_total || 0).toLocaleString()}
          </Text>
        </View>
      </View>

      {canGenerate && (facultiesRoster.length > 0 || teachersList.length > 0) && (
        <View style={styles.formCard}>
          <Text style={styles.cardHeading}>All Faculties — Predefined Salary &amp; Quick Pay</Text>
          {(facultiesRoster.length > 0 ? facultiesRoster : teachersList).map((f) => (
            <View key={f.id} style={[styles.instRow, { marginTop: 6, justifyContent: 'space-between' }]}>
              <View style={{ flex: 1, marginRight: 8 }}>
                <Text style={{ fontSize: 12, fontWeight: '800', color: '#0F172A' }}>{f.name}</Text>
                <Text style={{ fontSize: 10, color: '#64748B' }}>
                  Basic ₹{Number(f.basic_salary || 0).toLocaleString()} • HRA ₹{Number(f.hra || 0).toLocaleString()} • TDS ₹{Number(f.tds_deduction || 0).toLocaleString()}
                </Text>
                <Text style={{ fontSize: 11, fontWeight: '800', color: '#059669' }}>
                  Net Payable: ₹{Number(f.net_salary || 0).toLocaleString()}
                </Text>
              </View>
              <TouchableOpacity
                style={[styles.miniGreenBtn, { opacity: Number(f.net_salary || 0) > 0 ? 1 : 0.45 }]}
                disabled={!(Number(f.net_salary || 0) > 0)}
                onPress={() => handleQuickPay(f)}
              >
                <Text style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '800' }}>Mark Paid &amp; Slip</Text>
              </TouchableOpacity>
            </View>
          ))}
        </View>
      )}

      {canGenerate && (
        <TouchableOpacity
          style={[styles.successBtn, { marginBottom: 12 }]}
          onPress={() => setShowForm(!showForm)}
        >
          <Text style={styles.primaryBtnText}>
            {showForm ? 'Hide Custom Payslip Form' : '+ Custom / Override Payslip'}
          </Text>
        </TouchableOpacity>
      )}

      {canGenerate && showForm && (
        <View style={styles.formCard}>
          <Text style={styles.cardHeading}>Issue Faculty Salary Slip</Text>
          <SearchableSelector
            label="SELECT FACULTY MEMBER *"
            placeholder="Choose Faculty Member..."
            searchPlaceholder="Search faculty by name or phone..."
            selectedValue={selectedTeacherId}
            valueLabel={
              selectedFacultyObj
                ? `${selectedFacultyObj.name} (${selectedFacultyObj.phone})`
                : ''
            }
            options={(facultiesRoster.length > 0 ? facultiesRoster : teachersList).map((t) => ({
              value: t.id,
              label: t.name,
              subLabel: `${t.phone} • Net ₹${Number(t.net_salary || 0).toLocaleString()}`,
            }))}
            onSelect={(id) => {
              setSelectedTeacherId(id);
              const found = (facultiesRoster.length > 0 ? facultiesRoster : teachersList).find((x) => Number(x.id) === Number(id));
              applyPredefinedSalary(found);
            }}
          />

          <View style={styles.twoCol}>
            <View style={{ flex: 1 }}>
              <Text style={styles.fieldLbl}>PAY MONTH (YYYY-MM)</Text>
              <TextInput style={styles.input} value={payMonth} onChangeText={setPayMonth} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.fieldLbl}>BASIC SALARY (₹) *</Text>
              <TextInput
                style={styles.input}
                keyboardType="numeric"
                placeholder="25000"
                value={baseSalary}
                onChangeText={setBaseSalary}
              />
            </View>
          </View>

          <View style={styles.twoCol}>
            <View style={{ flex: 1 }}>
              <Text style={styles.fieldLbl}>HRA (₹)</Text>
              <TextInput
                style={styles.input}
                keyboardType="numeric"
                value={hra}
                onChangeText={setHra}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.fieldLbl}>ALLOWANCES (₹)</Text>
              <TextInput
                style={styles.input}
                keyboardType="numeric"
                value={allowances}
                onChangeText={setAllowances}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.fieldLbl}>BONUS (₹)</Text>
              <TextInput
                style={styles.input}
                keyboardType="numeric"
                value={bonus}
                onChangeText={setBonus}
              />
            </View>
          </View>

          <View style={styles.twoCol}>
            <View style={{ flex: 1 }}>
              <Text style={styles.fieldLbl}>TDS DEDUCTION (₹)</Text>
              <TextInput
                style={styles.input}
                keyboardType="numeric"
                value={tdsDeduction}
                onChangeText={setTdsDeduction}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.fieldLbl}>OTHER DED. (₹)</Text>
              <TextInput
                style={styles.input}
                keyboardType="numeric"
                value={otherDeductions}
                onChangeText={setOtherDeductions}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.fieldLbl}>STATUS</Text>
              <View style={{ flexDirection: 'row', gap: 6 }}>
                {['PAID', 'PENDING'].map((st) => (
                  <TouchableOpacity
                    key={st}
                    onPress={() => setPayStatus(st)}
                    style={[styles.chip, payStatus === st && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, payStatus === st && styles.chipTextActive]}>
                      {st}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          </View>

          <Text style={styles.fieldLbl}>METHOD</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
            {['Bank Transfer', 'UPI', 'Cash', 'Cheque'].map((m) => (
              <TouchableOpacity
                key={m}
                onPress={() => setPayMethod(m)}
                style={[styles.chip, payMethod === m && styles.chipActive]}
              >
                <Text style={[styles.chipText, payMethod === m && styles.chipTextActive]}>{m}</Text>
              </TouchableOpacity>
            ))}
          </View>

          <TextInput
            style={styles.input}
            placeholder="Notes / Remarks (optional)"
            value={notes}
            onChangeText={setNotes}
          />

          <TouchableOpacity
            style={styles.successBtn}
            onPress={handleGenerate}
            disabled={submitting}
          >
            <Text style={styles.primaryBtnText}>
              {submitting ? 'Generating...' : 'Confirm & Issue Payslip'}
            </Text>
          </TouchableOpacity>
        </View>
      )}

      {loading && payslips.length === 0 ? (
        <SkeletonCardList count={3} />
      ) : payslips.length === 0 ? (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyTitle}>No Faculty Payslips Yet</Text>
          <Text style={styles.emptySub}>Issued salary slips will appear here.</Text>
        </View>
      ) : (
        payslips.map((p) => (
          <View key={p.id} style={styles.itemCard}>
            <View style={styles.itemHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.itemTitle}>
                  {p.teacher_name} • {p.pay_month}
                </Text>
                <Text style={styles.itemSub}>
                  {p.payslip_no} • Net Pay ₹{Number(p.net_pay).toLocaleString()} ({p.payment_method})
                </Text>
              </View>
              <View
                style={[
                  styles.badge,
                  { backgroundColor: p.payment_status === 'PAID' ? '#DCFCE7' : '#FEF3C7' },
                ]}
              >
                <Text
                  style={{
                    fontSize: 10,
                    fontWeight: '800',
                    color: p.payment_status === 'PAID' ? '#166534' : '#92400E',
                  }}
                >
                  {p.payment_status}
                </Text>
              </View>
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
              <TouchableOpacity style={styles.pdfBtnSmall} onPress={() => openPayslipPdf(p)}>
                <Text style={styles.pdfBtnSmallTxt}>Download PDF Payslip</Text>
              </TouchableOpacity>
              {canGenerate && p.payment_status !== 'PAID' && (
                <TouchableOpacity style={styles.miniGreenBtn} onPress={() => handleMarkPaid(p.id)}>
                  <Text style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '800' }}>Mark Paid</Text>
                </TouchableOpacity>
              )}
              {canGenerate && (
                <TouchableOpacity style={styles.miniDelBtn} onPress={() => handleDeleteSlip(p)}>
                  <Text style={{ color: '#DC2626', fontSize: 11, fontWeight: '800' }}>Delete</Text>
                </TouchableOpacity>
              )}
            </View>
          </View>
        ))
      )}
    </ScrollView>
  );
}

// =====================================================================
// 3. TEACHER COMPANY & MARKETING EXPENSE SCREEN
// =====================================================================
const EXPENSE_CATS = {
  COMPANY: ['Rent', 'Electricity & Internet', 'Staff & Admin', 'Printing', 'Maintenance', 'Other'],
  MARKETING: ['Meta / Google Ads', 'Pamphlets & Banners', 'Events & Seminars', 'Outreach', 'Design', 'Other'],
};

export function TeacherExpensesScreen({
  serverUrl,
  instituteCode,
  teacherToken,
  onAuthInvalid,
}) {
  const [expenses, setExpenses] = useState([]);
  const [monthlyBreakdown, setMonthlyBreakdown] = useState([]);
  const [availableMonths, setAvailableMonths] = useState([]);
  const [summary, setSummary] = useState({});
  const [filterGroup, setFilterGroup] = useState('ALL');
  const [filterMonth, setFilterMonth] = useState('');
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [showForm, setShowForm] = useState(false);

  const [editId, setEditId] = useState(null);
  const [expGroup, setExpGroup] = useState('COMPANY');
  const [expCategory, setExpCategory] = useState('Rent');
  const [expTitle, setExpTitle] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [expDate, setExpDate] = useState(todayYmd());
  const [expMode, setExpMode] = useState('UPI');
  const [expVendor, setExpVendor] = useState('');
  const [expNotes, setExpNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const fetchExpenses = useCallback(async () => {
    if (!instituteCode || !teacherToken) return;
    setLoading(true);
    try {
      const mParam = filterMonth ? `&month=${encodeURIComponent(filterMonth)}` : '';
      const res = await fetch(
        `${serverUrl}/api/institutes/${instituteCode}/expenses?group=${filterGroup}${mParam}`,
        { headers: { 'X-Teacher-Token': teacherToken } }
      );
      if (res.status === 401) {
        onAuthInvalid && onAuthInvalid();
        return;
      }
      const data = await res.json();
      setExpenses(data.expenses || []);
      setMonthlyBreakdown(data.monthly_breakdown || []);
      setAvailableMonths(data.available_months || []);
      setSummary(data.summary || {});
    } catch (e) {
      Alert.alert('Error', 'Unable to load expenses.');
    } finally {
      setLoading(false);
    }
  }, [serverUrl, instituteCode, teacherToken, filterGroup, filterMonth, onAuthInvalid]);

  useEffect(() => {
    fetchExpenses();
  }, [fetchExpenses]);

  const resetForm = () => {
    setEditId(null);
    setExpGroup('COMPANY');
    setExpCategory('Rent');
    setExpTitle('');
    setExpAmount('');
    setExpDate(todayYmd());
    setExpMode('UPI');
    setExpVendor('');
    setExpNotes('');
  };

  const handleSave = async () => {
    if (!expTitle.trim() || !(parseFloat(expAmount) > 0)) {
      Alert.alert('Required', 'Enter expense title and positive amount.');
      return;
    }
    setSubmitting(true);
    try {
      const url = editId
        ? `${serverUrl}/api/institutes/${instituteCode}/expenses/${editId}`
        : `${serverUrl}/api/institutes/${instituteCode}/expenses`;
      const res = await fetch(url, {
        method: editId ? 'PUT' : 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Teacher-Token': teacherToken,
        },
        body: JSON.stringify({
          expense_group: expGroup,
          category: expCategory,
          title: expTitle.trim(),
          amount: parseFloat(expAmount),
          expense_date: expDate.trim() || todayYmd(),
          payment_mode: expMode,
          vendor_name: expVendor.trim() || null,
          notes: expNotes.trim() || null,
        }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.detail || 'Failed to save expense');
      resetForm();
      setShowForm(false);
      await fetchExpenses();
    } catch (e) {
      Alert.alert('Error', e.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = (item) => {
    Alert.alert('Delete Expense?', `Delete "${item.title}" (₹${item.amount})?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          const res = await fetch(
            `${serverUrl}/api/institutes/${instituteCode}/expenses/${item.id}`,
            { method: 'DELETE', headers: { 'X-Teacher-Token': teacherToken } }
          );
          if (res.ok) fetchExpenses();
        },
      },
    ]);
  };

  return (
    <ScrollView
      contentContainerStyle={styles.scrollContent}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await fetchExpenses();
            setRefreshing(false);
          }}
          colors={['#DB2777']}
        />
      }
    >
      <View style={styles.kpiRow}>
        <View style={styles.kpiBox}>
          <Text style={styles.kpiLbl}>TOTAL</Text>
          <Text style={styles.kpiVal}>₹{Number(summary.total_expense || 0).toLocaleString()}</Text>
        </View>
        <View style={styles.kpiBox}>
          <Text style={styles.kpiLbl}>COMPANY</Text>
          <Text style={[styles.kpiVal, { color: '#4F46E5' }]}>
            ₹{Number(summary.company_total || 0).toLocaleString()}
          </Text>
        </View>
        <View style={styles.kpiBox}>
          <Text style={styles.kpiLbl}>MARKETING</Text>
          <Text style={[styles.kpiVal, { color: '#DB2777' }]}>
            ₹{Number(summary.marketing_total || 0).toLocaleString()}
          </Text>
        </View>
      </View>

      <TouchableOpacity
        style={[styles.primaryBtn, { marginBottom: 10 }]}
        onPress={() => {
          if (showForm) resetForm();
          setShowForm(!showForm);
        }}
      >
        <Text style={styles.primaryBtnText}>
          {showForm ? 'Hide Expense Form' : '+ Log Company / Marketing Expense'}
        </Text>
      </TouchableOpacity>

      <View style={{ flexDirection: 'row', gap: 6, marginBottom: 8 }}>
        {['ALL', 'COMPANY', 'MARKETING'].map((g) => (
          <TouchableOpacity
            key={g}
            onPress={() => setFilterGroup(g)}
            style={[styles.chip, filterGroup === g && styles.chipActive]}
          >
            <Text style={[styles.chipText, filterGroup === g && styles.chipTextActive]}>
              {g === 'ALL' ? 'All' : g === 'COMPANY' ? 'Company' : 'Marketing'}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {availableMonths.length > 0 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 12 }}>
          <View style={{ flexDirection: 'row', gap: 6 }}>
            <TouchableOpacity
              onPress={() => setFilterMonth('')}
              style={[styles.chip, filterMonth === '' && styles.chipActive]}
            >
              <Text style={[styles.chipText, filterMonth === '' && styles.chipTextActive]}>All Months</Text>
            </TouchableOpacity>
            {availableMonths.map((ym) => (
              <TouchableOpacity
                key={ym}
                onPress={() => setFilterMonth(ym)}
                style={[styles.chip, filterMonth === ym && styles.chipActive]}
              >
                <Text style={[styles.chipText, filterMonth === ym && styles.chipTextActive]}>{ym}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </ScrollView>
      )}

      {showForm && (
        <View style={styles.formCard}>
          <Text style={styles.cardHeading}>
            {editId ? 'Edit Expense Entry' : 'Add Expense Entry'}
          </Text>
          <View style={[styles.twoCol, { marginBottom: 10 }]}>
            {['COMPANY', 'MARKETING'].map((g) => (
              <TouchableOpacity
                key={g}
                onPress={() => {
                  setExpGroup(g);
                  setExpCategory(EXPENSE_CATS[g][0]);
                }}
                style={[styles.modeBtn, expGroup === g && styles.modeBtnActive]}
              >
                <Text style={[styles.modeBtnText, expGroup === g && styles.modeBtnTextActive]}>
                  {g === 'COMPANY' ? 'Company Expense' : 'Marketing Expense'}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <Text style={styles.fieldLbl}>CATEGORY</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
            {(EXPENSE_CATS[expGroup] || EXPENSE_CATS.COMPANY).map((cat) => (
              <TouchableOpacity
                key={cat}
                onPress={() => setExpCategory(cat)}
                style={[styles.chip, expCategory === cat && styles.chipActive]}
              >
                <Text style={[styles.chipText, expCategory === cat && styles.chipTextActive]}>
                  {cat}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <TextInput
            style={styles.input}
            placeholder="Title (e.g. Monthly Rent / Meta Ad Boost)"
            value={expTitle}
            onChangeText={setExpTitle}
          />
          <View style={styles.twoCol}>
            <View style={{ flex: 1 }}>
              <Text style={styles.fieldLbl}>AMOUNT (₹) *</Text>
              <TextInput
                style={styles.input}
                keyboardType="numeric"
                placeholder="5000"
                value={expAmount}
                onChangeText={setExpAmount}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.fieldLbl}>DATE (YYYY-MM-DD)</Text>
              <TextInput style={styles.input} value={expDate} onChangeText={setExpDate} />
            </View>
          </View>

          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
            {['UPI', 'Bank Transfer', 'Cash', 'Card'].map((m) => (
              <TouchableOpacity
                key={m}
                onPress={() => setExpMode(m)}
                style={[styles.chip, expMode === m && styles.chipActive]}
              >
                <Text style={[styles.chipText, expMode === m && styles.chipTextActive]}>{m}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <TextInput
            style={styles.input}
            placeholder="Vendor / Agency (optional)"
            value={expVendor}
            onChangeText={setExpVendor}
          />
          <TextInput
            style={styles.input}
            placeholder="Notes (optional)"
            value={expNotes}
            onChangeText={setExpNotes}
          />

          <TouchableOpacity style={styles.primaryBtn} onPress={handleSave} disabled={submitting}>
            <Text style={styles.primaryBtnText}>
              {submitting ? 'Saving...' : editId ? 'Update Expense' : 'Save Expense'}
            </Text>
          </TouchableOpacity>
        </View>
      )}

      {loading && expenses.length === 0 ? (
        <SkeletonCardList count={3} />
      ) : expenses.length === 0 ? (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyTitle}>No Expenses Logged Yet</Text>
          <Text style={styles.emptySub}>Track center overhead and marketing spend separately.</Text>
        </View>
      ) : (
        (() => {
          const grouped = {};
          expenses.forEach((e) => {
            const ym = (e.expense_date || '').slice(0, 7) || 'Unknown';
            if (!grouped[ym]) grouped[ym] = [];
            grouped[ym].push(e);
          });
          const metaByMonth = {};
          (monthlyBreakdown || []).forEach((mb) => { metaByMonth[mb.month] = mb; });
          return Object.keys(grouped).sort().reverse().map((ym) => {
            const meta = metaByMonth[ym] || { month_label: ym, company_total: 0, marketing_total: 0, total: 0 };
            return (
              <View key={ym} style={{ marginBottom: 14 }}>
                <View style={{ backgroundColor: '#F1F5F9', borderRadius: 12, padding: 10, borderWidth: 1, borderColor: '#CBD5E1', marginBottom: 8 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Text style={{ fontSize: 13, fontWeight: '900', color: '#0F172A' }}>{meta.month_label || ym}</Text>
                    <Text style={{ fontSize: 13, fontWeight: '900', color: '#0F172A' }}>₹{Number(meta.total || 0).toLocaleString()}</Text>
                  </View>
                  <Text style={{ fontSize: 11, fontWeight: '700', color: '#475569', marginTop: 2 }}>
                    Company: ₹{Number(meta.company_total || 0).toLocaleString()} • Marketing: ₹{Number(meta.marketing_total || 0).toLocaleString()}
                  </Text>
                </View>
                {grouped[ym].map((e) => (
                  <View key={e.id} style={styles.itemCard}>
                    <View style={styles.itemHeader}>
                      <View style={{ flex: 1 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                          <View
                            style={[
                              styles.badge,
                              { backgroundColor: e.expense_group === 'MARKETING' ? '#FCE7F3' : '#EEF2FF' },
                            ]}
                          >
                            <Text
                              style={{
                                fontSize: 9,
                                fontWeight: '900',
                                color: e.expense_group === 'MARKETING' ? '#9D174D' : '#3730A3',
                              }}
                            >
                              {e.expense_group}
                            </Text>
                          </View>
                          <Text style={styles.itemTitle}>{e.title}</Text>
                        </View>
                        <Text style={styles.itemSub}>
                          {e.category} • {e.expense_date} • {e.payment_mode}
                          {e.vendor_name ? ` • ${e.vendor_name}` : ''}
                        </Text>
                      </View>
                      <Text style={{ fontSize: 15, fontWeight: '900', color: '#0F172A' }}>
                        ₹{Number(e.amount).toLocaleString()}
                      </Text>
                    </View>
                    <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
                      <TouchableOpacity
                        style={styles.receiptChip}
                        onPress={() => {
                          setEditId(e.id);
                          setExpGroup(e.expense_group);
                          setExpCategory(e.category);
                          setExpTitle(e.title);
                          setExpAmount(String(e.amount));
                          setExpDate(e.expense_date);
                          setExpMode(e.payment_mode || 'UPI');
                          setExpVendor(e.vendor_name || '');
                          setExpNotes(e.notes || '');
                          setShowForm(true);
                        }}
                      >
                        <Text style={styles.receiptChipText}>Edit</Text>
                      </TouchableOpacity>
                      <TouchableOpacity style={styles.miniDelBtn} onPress={() => handleDelete(e)}>
                        <Text style={{ color: '#DC2626', fontSize: 11, fontWeight: '800' }}>Delete</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ))}
              </View>
            );
          });
        })()
      )}
    </ScrollView>
  );
}

// =====================================================================
// 4. TEACHER ENQUIRIES & LEAD RESPONSE TRACKING SCREEN
// =====================================================================
const ENQ_SOURCES = ['Calling', 'Walk-in', 'WhatsApp', 'Referral', 'Online / Ads', 'Other'];
const ENQ_STATUSES = ['New', 'Follow-up', 'Interested', 'Visited', 'Converted', 'Not Interested'];
const ENQ_COUNTRY_CODES = ['IN +91', 'AE +971', 'US +1', 'GB +44', 'SG +65'];
const ENQ_ACADEMIC_YEARS = ['2025-26', '2026-27', '2027-28', '2028-29'];
const ENQ_GENDERS = ['Male', 'Female', 'Other'];

function splitPhoneCode(rawPhone) {
  const txt = String(rawPhone || '').trim();
  const match = txt.match(/^(\+\d{1,4})\s+(.+)$/);
  if (match) {
    const codeFound = ENQ_COUNTRY_CODES.find((c) => c.endsWith(match[1]));
    return { code: codeFound || 'IN +91', number: match[2].trim() };
  }
  return { code: 'IN +91', number: txt };
}

function combinePhoneCode(codeLabel, rawNumber) {
  const cleanNum = String(rawNumber || '').trim();
  if (!cleanNum) return '';
  if (!codeLabel || codeLabel === 'IN +91') return cleanNum;
  const dial = codeLabel.split(' ').pop();
  return cleanNum.startsWith('+') ? cleanNum : `${dial} ${cleanNum}`;
}

const BULK_CATEGORIES = [
  'Admission Bulk',
  'Test Results',
  'Attendance Export',
  'Fee Ledger',
  'Scanned Forms',
  'General Archive',
];

function formatCompactBytes(b) {
  const num = Number(b) || 0;
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
  return `${(num / (1024 * 1024)).toFixed(2)} MB`;
}

async function readBulkUriAsBase64(uri) {
  if (!uri) return '';
  try {
    const fs = require('expo-file-system');
    if (fs?.File) {
      const file = new fs.File(uri);
      if (typeof file.base64 === 'function') return await file.base64();
    }
    if (fs?.readAsStringAsync) {
      return await fs.readAsStringAsync(uri, { encoding: 'base64' });
    }
  } catch (e) {}
  try {
    const legacyFs = require('expo-file-system/legacy');
    if (legacyFs?.readAsStringAsync) {
      return await legacyFs.readAsStringAsync(uri, { encoding: 'base64' });
    }
  } catch (e) {}
  const res = await fetch(uri);
  const buf = await res.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return typeof btoa === 'function' ? btoa(bin) : '';
}

export function TeacherEnquiriesScreen({
  serverUrl,
  instituteCode,
  teacherToken,
  instituteClasses = [],
  onAuthInvalid,
}) {
  const [enqSubTab, setEnqSubTab] = useState('leads'); // 'leads' | 'bulk'
  const [enquiries, setEnquiries] = useState([]);
  const [summary, setSummary] = useState({});
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [searchQ, setSearchQ] = useState('');
  const [debouncedSearchQ, setDebouncedSearchQ] = useState('');
  useEffect(() => {
    if (!searchQ) {
      setDebouncedSearchQ('');
      return;
    }
    const timer = setTimeout(() => setDebouncedSearchQ(searchQ), 200);
    return () => clearTimeout(timer);
  }, [searchQ]);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [showForm, setShowForm] = useState(false);

  const [bulkFiles, setBulkFiles] = useState([]);
  const [bulkSummary, setBulkSummary] = useState({ count: 0, original_bytes: 0, stored_bytes: 0, saved_pct: 0 });
  const [bulkLoading, setBulkLoading] = useState(false);
  const [bulkTitle, setBulkTitle] = useState('');
  const [bulkCategory, setBulkCategory] = useState('Admission Bulk');
  const [bulkNotes, setBulkNotes] = useState('');
  const [bulkPendingFile, setBulkPendingFile] = useState(null);
  const [bulkUploading, setBulkUploading] = useState(false);

  const [editId, setEditId] = useState(null);
  const [nameInput, setNameInput] = useState('');
  const [phoneCode, setPhoneCode] = useState('IN +91');
  const [phoneInput, setPhoneInput] = useState('');
  const [academicYear, setAcademicYear] = useState('2026-27');
  const [classInput, setClassInput] = useState('');
  const [emailInput, setEmailInput] = useState('');
  const [genderInput, setGenderInput] = useState('');
  const [dobInput, setDobInput] = useState('');
  const [parentNameInput, setParentNameInput] = useState('');
  const [parentPhoneCode, setParentPhoneCode] = useState('IN +91');
  const [parentPhoneInput, setParentPhoneInput] = useState('');
  const [parentEmailInput, setParentEmailInput] = useState('');
  const [sourceInput, setSourceInput] = useState('Calling');
  const [statusInput, setStatusInput] = useState('New');
  const [convInput, setConvInput] = useState('');
  const [followupInput, setFollowupInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [pickerState, setPickerState] = useState(null); // { title, options, selected, onSelect }

  const fetchEnquiries = useCallback(async () => {
    if (!instituteCode || !teacherToken) return;
    setLoading(true);
    try {
      const res = await fetch(
        `${serverUrl}/api/institutes/${instituteCode}/enquiries?status=${encodeURIComponent(statusFilter)}`,
        { headers: { 'X-Teacher-Token': teacherToken } }
      );
      if (res.status === 401) {
        onAuthInvalid && onAuthInvalid();
        return;
      }
      const data = await res.json();
      setEnquiries(data.enquiries || []);
      setSummary(data.summary || {});
    } catch (e) {
      Alert.alert('Error', 'Unable to load enquiries.');
    } finally {
      setLoading(false);
    }
  }, [serverUrl, instituteCode, teacherToken, statusFilter, onAuthInvalid]);

  const fetchBulkFiles = useCallback(async () => {
    if (!instituteCode || !teacherToken) return;
    setBulkLoading(true);
    try {
      const res = await fetch(
        `${serverUrl}/api/institutes/${instituteCode}/bulk-files`,
        { headers: { 'X-Teacher-Token': teacherToken } }
      );
      if (res.status === 401) {
        onAuthInvalid && onAuthInvalid();
        return;
      }
      if (res.ok) {
        const data = await res.json();
        setBulkFiles(data.files || []);
        setBulkSummary(data.summary || { count: 0, original_bytes: 0, stored_bytes: 0, saved_pct: 0 });
      }
    } catch (e) {
    } finally {
      setBulkLoading(false);
    }
  }, [serverUrl, instituteCode, teacherToken, onAuthInvalid]);

  useEffect(() => {
    fetchEnquiries();
    fetchBulkFiles();
  }, [fetchEnquiries, fetchBulkFiles]);

  const handlePickBulkDoc = async () => {
    let DocumentPicker = null;
    try {
      const mod = require('expo-document-picker');
      // Guard that native module ExpoDocumentPicker is actually compiled into this app binary
      if (mod && typeof mod.getDocumentAsync === 'function') {
        DocumentPicker = mod;
      }
    } catch (e) {
      DocumentPicker = null;
    }
    if (!DocumentPicker) {
      Alert.alert(
        'Rebuild App for Excel / PDF Picker',
        'Your installed app build does not include the native Document Picker module yet (OTA updates only update UI, not native modules). Rebuild once via `eas build` or open in Expo Go to pick Excel, CSV & PDF files — or pick a Photo/Scan instead.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Pick Photo / Scan', onPress: handlePickBulkPhoto },
        ]
      );
      return;
    }
    try {
      const res = await DocumentPicker.getDocumentAsync({
        type: '*/*',
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (res?.canceled) return;
      const asset = Array.isArray(res?.assets) && res.assets[0] ? res.assets[0] : (res?.uri ? res : null);
      if (!asset) return;
      if (asset.size && asset.size > 15 * 1024 * 1024) {
        Alert.alert('File Too Large', 'Please choose an Excel, CSV, PDF, or photo file under 15 MB.');
        return;
      }
      const fname = asset.name || 'bulk_upload.xlsx';
      const lower = fname.toLowerCase();
      let mime = asset.mimeType || 'application/octet-stream';
      if (lower.endsWith('.xlsx')) mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      else if (lower.endsWith('.xls')) mime = 'application/vnd.ms-excel';
      else if (lower.endsWith('.csv')) mime = 'text/csv';
      else if (lower.endsWith('.pdf')) mime = 'application/pdf';
      else if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) mime = 'image/jpeg';
      else if (lower.endsWith('.png')) mime = 'image/png';
      else if (lower.endsWith('.webp')) mime = 'image/webp';

      const allowedExt = /\.(xlsx|xls|csv|pdf|jpe?g|png|webp)$/i.test(lower);
      const allowedMime = /(spreadsheetml|ms-excel|csv|pdf|image\/)/i.test(mime);
      if (!allowedExt && !allowedMime) {
        Alert.alert('Unsupported File', 'Select an Excel (.xlsx, .xls), CSV (.csv), PDF (.pdf), or image file.');
        return;
      }

      let b64 = asset.base64 || '';
      if (!b64 && asset.uri) {
        try {
          b64 = await readBulkUriAsBase64(asset.uri);
        } catch (readErr) {
          b64 = '';
        }
      }
      if (!b64 && !asset.uri) {
        Alert.alert('Read Error', 'Could not read selected file bytes.');
        return;
      }
      const rawBytes = asset.size || (b64 ? Math.floor((b64.length * 3) / 4) : 0);
      setBulkPendingFile({
        uri: asset.uri || null,
        base64: b64 || null,
        fileName: fname,
        mimeType: mime,
        rawBytes,
      });
      if (!bulkTitle.trim()) {
        setBulkTitle(fname.replace(/\.[^.]+$/, ''));
      }
    } catch (e) {
      const msg = String(e?.message || '');
      if (msg.includes('ExpoDocumentPicker') || msg.includes('native module')) {
        Alert.alert(
          'Rebuild App for Excel / PDF Picker',
          'The installed binary needs an `eas build` rebuild to enable native Excel/PDF file picking (or open in Expo Go).',
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Pick Photo / Scan', onPress: handlePickBulkPhoto },
          ]
        );
      } else {
        Alert.alert('Picker Error', msg || 'Could not select file.');
      }
    }
  };

  const handlePickBulkPhoto = async () => {
    let ImagePicker;
    try {
      ImagePicker = require('expo-image-picker');
    } catch (e) {
      ImagePicker = null;
    }
    if (!ImagePicker || !ImagePicker.launchImageLibraryAsync) {
      Alert.alert('Unavailable', 'Gallery picker is unavailable on this device.');
      return;
    }
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm?.granted) {
        Alert.alert('Permission Required', 'Allow gallery access to upload bulk sheet photos.');
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions ? ImagePicker.MediaTypeOptions.Images : ['images'],
        allowsEditing: false,
        quality: 0.55,
        base64: true,
      });
      if (result.canceled || !result.assets || !result.assets[0]) return;
      const asset = result.assets[0];
      const b64 = asset.base64 || (await readBulkUriAsBase64(asset.uri));
      if (!b64) {
        Alert.alert('Read Error', 'Could not read image bytes.');
        return;
      }
      const rawBytes = Math.floor((b64.length * 3) / 4);
      const fname = asset.fileName || `bulk_photo_${Date.now()}.jpg`;
      setBulkPendingFile({
        base64: b64,
        fileName: fname,
        mimeType: asset.mimeType || 'image/jpeg',
        rawBytes,
      });
      if (!bulkTitle.trim()) {
        setBulkTitle(fname.replace(/\.[^.]+$/, ''));
      }
    } catch (e) {
      Alert.alert('Photo Error', e.message || 'Could not pick photo.');
    }
  };

  const handleUploadBulkFile = async () => {
    if (!bulkPendingFile) {
      Alert.alert('Select File', 'Choose an Excel sheet, CSV, PDF, or photo to upload.');
      return;
    }
    setBulkUploading(true);
    try {
      let res;
      if (bulkPendingFile.base64) {
        res = await fetch(`${serverUrl}/api/institutes/${instituteCode}/bulk-files`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Teacher-Token': teacherToken,
          },
          body: JSON.stringify({
            title: bulkTitle.trim() || bulkPendingFile.fileName,
            category: bulkCategory,
            notes: bulkNotes.trim() || null,
            filename: bulkPendingFile.fileName,
            content_type: bulkPendingFile.mimeType,
            file_base64: bulkPendingFile.base64,
          }),
        });
      } else {
        const fd = new FormData();
        fd.append('title', bulkTitle.trim() || bulkPendingFile.fileName);
        fd.append('category', bulkCategory);
        if (bulkNotes.trim()) fd.append('notes', bulkNotes.trim());
        fd.append('file', {
          uri: bulkPendingFile.uri,
          name: bulkPendingFile.fileName,
          type: bulkPendingFile.mimeType,
        });
        res = await fetch(`${serverUrl}/api/institutes/${instituteCode}/bulk-files`, {
          method: 'POST',
          headers: { 'X-Teacher-Token': teacherToken },
          body: fd,
        });
      }
      const rawText = await res.text();
      let data = {};
      try {
        data = rawText ? JSON.parse(rawText) : {};
      } catch (e) {}
      if (!res.ok) {
        if (res.status === 404) {
          throw new Error('Bulk Entry API (404) is not yet deployed on the backend server. Push & deploy the backend to Render.');
        }
        throw new Error(data.detail || `Upload failed (${res.status})`);
      }
      const savedPct = data.file?.saved_pct ?? 0;
      const origTxt = formatCompactBytes(data.file?.original_bytes || bulkPendingFile.rawBytes);
      const storedTxt = formatCompactBytes(data.file?.stored_bytes || 0);
      setBulkPendingFile(null);
      setBulkTitle('');
      setBulkNotes('');
      await fetchBulkFiles();
      Alert.alert(
        'Saved to Bulk Vault',
        `Compressed ${origTxt} -> ${storedTxt} (${savedPct}% smaller). Ready to download anytime.`
      );
    } catch (e) {
      Alert.alert('Upload Failed', e.message || 'Unable to upload bulk file.');
    } finally {
      setBulkUploading(false);
    }
  };

  const handleDownloadBulkFile = async (f) => {
    await downloadAndOpenMaskedDocument({
      url: `${serverUrl}${f.download_url}`,
      fileName: f.filename || 'bulk_data',
      title: f.title || f.filename || 'Bulk Data File',
      headers: { 'X-Teacher-Token': teacherToken },
    });
  };

  const handleDeleteBulkFile = (f) => {
    Alert.alert('Delete Bulk File?', `Remove "${f.title || f.filename}" from the vault?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          const snapshot = bulkFiles;
          setBulkFiles((prev) => prev.filter((item) => item.id !== f.id));
          try {
            const res = await fetch(`${serverUrl}/api/institutes/${instituteCode}/bulk-files/${f.id}`, {
              method: 'DELETE',
              headers: { 'X-Teacher-Token': teacherToken },
            });
            if (!res.ok) throw new Error('Delete rejected');
            fetchBulkFiles();
          } catch (e) {
            setBulkFiles(snapshot);
            Alert.alert('Error', 'Unable to delete bulk file — restored.');
          }
        },
      },
    ]);
  };

  const resetForm = () => {
    setEditId(null);
    setNameInput('');
    setPhoneCode('IN +91');
    setPhoneInput('');
    setAcademicYear('2026-27');
    setClassInput('');
    setEmailInput('');
    setGenderInput('');
    setDobInput('');
    setParentNameInput('');
    setParentPhoneCode('IN +91');
    setParentPhoneInput('');
    setParentEmailInput('');
    setSourceInput('Calling');
    setStatusInput('New');
    setConvInput('');
    setFollowupInput('');
  };

  const handleSave = async () => {
    if (!nameInput.trim() || !phoneInput.trim()) {
      Alert.alert('Required', 'Name and Phone No are required.');
      return;
    }
    setSubmitting(true);
    try {
      const url = editId
        ? `${serverUrl}/api/institutes/${instituteCode}/enquiries/${editId}`
        : `${serverUrl}/api/institutes/${instituteCode}/enquiries`;
      const res = await fetch(url, {
        method: editId ? 'PUT' : 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Teacher-Token': teacherToken,
        },
        body: JSON.stringify({
          name: nameInput.trim(),
          phone: combinePhoneCode(phoneCode, phoneInput),
          target_class: classInput.trim() || null,
          academic_year: academicYear || null,
          email: emailInput.trim() || null,
          gender: genderInput || null,
          dob: dobInput.trim() || null,
          parent_name: parentNameInput.trim() || null,
          parent_phone: combinePhoneCode(parentPhoneCode, parentPhoneInput) || null,
          parent_email: parentEmailInput.trim() || null,
          source: sourceInput,
          status: statusInput,
          last_conversation: convInput.trim() || null,
          next_followup_date: followupInput.trim() || null,
        }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.detail || 'Failed to save enquiry');
      resetForm();
      setShowForm(false);
      await fetchEnquiries();
    } catch (e) {
      Alert.alert('Error', e.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = (item) => {
    Alert.alert('Delete Lead?', `Remove enquiry for ${item.name}?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          const snapshot = enquiries;
          setEnquiries((prev) => prev.filter((e) => e.id !== item.id));
          try {
            const res = await fetch(`${serverUrl}/api/institutes/${instituteCode}/enquiries/${item.id}`, {
              method: 'DELETE',
              headers: { 'X-Teacher-Token': teacherToken },
            });
            if (!res.ok) throw new Error('Delete failed');
            fetchEnquiries();
          } catch (e) {
            setEnquiries(snapshot);
            Alert.alert('Error', 'Failed to delete enquiry — restored.');
          }
        },
      },
    ]);
  };

  const filtered = enquiries.filter((r) => {
    const q = debouncedSearchQ.trim().toLowerCase();
    if (!q) return true;
    return `${r.name} ${r.phone} ${r.target_class} ${r.email || ''} ${r.parent_name || ''} ${r.parent_phone || ''} ${r.source} ${r.status} ${r.last_conversation}`.toLowerCase().includes(q);
  });

  const statusColor = (st) => {
    if (st === 'Converted') return { bg: '#DCFCE7', fg: '#166534' };
    if (st === 'Interested' || st === 'Visited') return { bg: '#EEF2FF', fg: '#3730A3' };
    if (st === 'Follow-up') return { bg: '#FEF3C7', fg: '#92400E' };
    if (st === 'Not Interested') return { bg: '#FEE2E2', fg: '#B91C1C' };
    return { bg: '#E0F2FE', fg: '#0369A1' };
  };

  return (
    <ScrollView
      contentContainerStyle={styles.scrollContent}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await Promise.all([fetchEnquiries(), fetchBulkFiles()]);
            setRefreshing(false);
          }}
          colors={['#2563EB']}
        />
      }
    >
      <AnimatedSegmentedPill
        options={[
          { key: 'leads', label: `Leads CRM (${summary.total || 0})` },
          { key: 'bulk', label: `Bulk Entry (${bulkFiles.length})` },
        ]}
        value={enqSubTab}
        onChange={setEnqSubTab}
        style={{ marginBottom: 12 }}
      />

      {enqSubTab === 'bulk' ? (
        <View>
          <View style={styles.formCard}>
            <Text style={styles.cardHeading}>Upload Bulk Data (Excel / PDF / Photo)</Text>
            <Text style={[styles.emptySub, { textAlign: 'left', marginTop: -4, marginBottom: 10 }]}>
              Files are automatically compressed & optimized on upload so they consume minimal storage and download bandwidth.
            </Text>

            <Text style={styles.fieldLbl}>DATASET TITLE</Text>
            <TextInput
              style={styles.input}
              placeholder="e.g. Class 11 Admission Register 2026"
              placeholderTextColor="#475569"
              value={bulkTitle}
              onChangeText={setBulkTitle}
            />

            <Text style={styles.fieldLbl}>CATEGORY</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 10 }}>
              <View style={{ flexDirection: 'row', gap: 6 }}>
                {BULK_CATEGORIES.map((cat) => {
                  const active = bulkCategory === cat;
                  return (
                    <TouchableOpacity
                      key={cat}
                      style={[styles.chip, active && styles.chipActive]}
                      onPress={() => setBulkCategory(cat)}
                    >
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>{cat}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </ScrollView>

            <Text style={styles.fieldLbl}>NOTES (OPTIONAL)</Text>
            <TextInput
              style={styles.input}
              placeholder="e.g. Scanned walk-in sheets or Excel roll list"
              placeholderTextColor="#475569"
              value={bulkNotes}
              onChangeText={setBulkNotes}
            />

            <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10 }}>
              <TouchableOpacity
                style={[styles.secondaryBtn, { flex: 1, borderWidth: 1, borderColor: '#CBD5E1' }]}
                onPress={handlePickBulkDoc}
              >
                <Text style={{ fontSize: 12, fontWeight: '800', color: '#1E293B' }}>Excel / CSV / PDF</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.secondaryBtn, { flex: 1, borderWidth: 1, borderColor: '#CBD5E1' }]}
                onPress={handlePickBulkPhoto}
              >
                <Text style={{ fontSize: 12, fontWeight: '800', color: '#1E293B' }}>Photo / Scan</Text>
              </TouchableOpacity>
            </View>

            {bulkPendingFile ? (
              <View style={[styles.subBox, { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }]}>
                <View style={{ flex: 1, marginRight: 8 }}>
                  <Text style={{ fontSize: 12, fontWeight: '800', color: '#0F172A' }} numberOfLines={1}>
                    {bulkPendingFile.fileName}
                  </Text>
                  <Text style={{ fontSize: 11, color: '#475569', marginTop: 2 }}>
                    Raw size: {formatCompactBytes(bulkPendingFile.rawBytes)} • Ready for compression
                  </Text>
                </View>
                <TouchableOpacity onPress={() => setBulkPendingFile(null)}>
                  <Text style={{ fontSize: 11, fontWeight: '800', color: '#DC2626' }}>Clear</Text>
                </TouchableOpacity>
              </View>
            ) : null}

            <TouchableOpacity
              style={[styles.primaryBtn, { opacity: bulkUploading ? 0.7 : 1 }]}
              onPress={handleUploadBulkFile}
              disabled={bulkUploading}
            >
              {bulkUploading ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.primaryBtnText}>Compress & Save to Bulk Vault</Text>
              )}
            </TouchableOpacity>
          </View>

          {bulkLoading && bulkFiles.length === 0 ? (
            <SkeletonCardList count={2} />
          ) : bulkFiles.length === 0 ? (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyTitle}>No Bulk Data Files Yet</Text>
              <Text style={styles.emptySub}>
                Upload coaching Excel sheets, PDFs, or scanned register photos above to store them compressed for anytime download.
              </Text>
            </View>
          ) : (
            bulkFiles.map((f) => {
              const kindBg = f.file_kind === 'EXCEL' ? '#DCFCE7' : f.file_kind === 'PDF' ? '#FEE2E2' : '#EDE9FE';
              const kindFg = f.file_kind === 'EXCEL' ? '#166534' : f.file_kind === 'PDF' ? '#B91C1C' : '#6D28D9';
              return (
                <View key={f.id} style={styles.itemCard}>
                  <View style={styles.itemHeader}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.itemTitle} numberOfLines={1}>{f.title || f.filename}</Text>
                      <Text style={styles.itemSub} numberOfLines={1}>
                        {f.category} • {f.filename}
                      </Text>
                    </View>
                    <View style={[styles.badge, { backgroundColor: kindBg }]}>
                      <Text style={{ fontSize: 10, fontWeight: '900', color: kindFg }}>{f.file_kind || 'FILE'}</Text>
                    </View>
                  </View>

                  {!!f.uploaded_by && (
                    <Text style={{ fontSize: 10, color: '#64748B', marginTop: 6 }}>
                      By {f.uploaded_by}
                    </Text>
                  )}

                  {!!f.notes && (
                    <Text style={{ fontSize: 11, color: '#475569', marginTop: 5 }}>{f.notes}</Text>
                  )}

                  <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
                    <TouchableOpacity
                      style={[styles.miniPayBtn, { flex: 1, paddingVertical: 8, alignItems: 'center' }]}
                      onPress={() => handleDownloadBulkFile(f)}
                    >
                      <Text style={{ color: '#FFFFFF', fontSize: 12, fontWeight: '800' }}>Download File</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.miniDelBtn, { paddingVertical: 8, paddingHorizontal: 14, justifyContent: 'center' }]}
                      onPress={() => handleDeleteBulkFile(f)}
                    >
                      <Text style={{ color: '#DC2626', fontSize: 12, fontWeight: '800' }}>Delete</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              );
            })
          )}
        </View>
      ) : (
      <View>
      <View style={styles.kpiRow}>
        <View style={styles.kpiBox}>
          <Text style={styles.kpiLbl} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>TOTAL</Text>
          <Text style={styles.kpiVal}>{summary.total || 0}</Text>
        </View>
        <View style={styles.kpiBox}>
          <Text style={styles.kpiLbl} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>NEW</Text>
          <Text style={[styles.kpiVal, { color: '#0284C7' }]}>{summary.new_count || 0}</Text>
        </View>
        <View style={styles.kpiBox}>
          <Text style={styles.kpiLbl} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>FOLLOW-UP</Text>
          <Text style={[styles.kpiVal, { color: '#D97706' }]}>{summary.followup_count || 0}</Text>
        </View>
        <View style={styles.kpiBox}>
          <Text style={styles.kpiLbl} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>CONVERTED</Text>
          <Text style={[styles.kpiVal, { color: '#059669' }]}>{summary.converted_count || 0}</Text>
        </View>
      </View>

      {!showForm && (
        <TouchableOpacity
          style={[styles.primaryBtn, { marginBottom: 12, backgroundColor: '#3B82F6', borderRadius: 8 }]}
          onPress={() => {
            resetForm();
            setShowForm(true);
          }}
        >
          <Text style={styles.primaryBtnText}>+ Add Enquiry</Text>
        </TouchableOpacity>
      )}

      {showForm && (
        <View style={styles.enqFormCard}>
          <View style={styles.enqHeaderRow}>
            <TouchableOpacity
              onPress={() => {
                resetForm();
                setShowForm(false);
              }}
              style={{ paddingRight: 10, paddingVertical: 2 }}
            >
              <Text style={{ fontSize: 18, fontWeight: '800', color: '#0F172A' }}>←</Text>
            </TouchableOpacity>
            <Text style={styles.enqHeaderTitle}>{editId ? 'Update Enquiry' : 'Add Enquiry'}</Text>
          </View>

          <Text style={styles.enqFieldLabel}>
            Name <Text style={{ color: '#EF4444' }}>*</Text>
          </Text>
          <TextInput
            style={styles.enqInput}
            placeholder="Enter Name"
            value={nameInput}
            onChangeText={setNameInput}
          />

          <Text style={styles.enqFieldLabel}>
            Phone No <Text style={{ color: '#EF4444' }}>*</Text>
          </Text>
          <View style={styles.enqRowGap}>
            <TouchableOpacity
              style={styles.enqCountryBox}
              onPress={() =>
                setPickerState({
                  title: 'Country Code',
                  options: ENQ_COUNTRY_CODES,
                  selected: phoneCode,
                  onSelect: (val) => setPhoneCode(val),
                })
              }
            >
              <Text style={styles.enqSelectVal}>{phoneCode}</Text>
              <Text style={styles.enqChevron}>⌄</Text>
            </TouchableOpacity>
            <TextInput
              style={[styles.enqInput, { flex: 1, marginBottom: 0 }]}
              placeholder="Enter Phone no."
              keyboardType="phone-pad"
              value={phoneInput}
              onChangeText={setPhoneInput}
            />
          </View>

          <View style={styles.enqRowGap}>
            <View style={{ flex: 1 }}>
              <Text style={styles.enqFieldLabel}>Academic Year</Text>
              <TouchableOpacity
                style={styles.enqSelectBox}
                onPress={() =>
                  setPickerState({
                    title: 'Academic Year',
                    options: ENQ_ACADEMIC_YEARS,
                    selected: academicYear,
                    onSelect: (val) => setAcademicYear(val),
                  })
                }
              >
                <Text style={styles.enqSelectVal}>{academicYear || '2026-27'}</Text>
                <Text style={styles.enqChevron}>⌄</Text>
              </TouchableOpacity>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.enqFieldLabel}>Class Enquired</Text>
              <TextInput
                style={[styles.enqInput, { marginBottom: 0 }]}
                placeholder="e.g. Class 12"
                value={classInput}
                onChangeText={setClassInput}
              />
            </View>
          </View>

          {instituteClasses.length > 0 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 8, marginBottom: 12 }}>
              <View style={{ flexDirection: 'row', gap: 6 }}>
                {instituteClasses.map((c) => (
                  <TouchableOpacity
                    key={c.id}
                    onPress={() => setClassInput(c.name)}
                    style={[styles.chip, classInput === c.name && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, classInput === c.name && styles.chipTextActive]}>{c.name}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </ScrollView>
          )}

          <Text style={styles.enqFieldLabel}>Email</Text>
          <TextInput
            style={styles.enqInput}
            placeholder="Enter email id"
            keyboardType="email-address"
            autoCapitalize="none"
            value={emailInput}
            onChangeText={setEmailInput}
          />

          <View style={styles.enqRowGap}>
            <View style={{ flex: 1 }}>
              <Text style={styles.enqFieldLabel}>Gender</Text>
              <TouchableOpacity
                style={styles.enqSelectBox}
                onPress={() =>
                  setPickerState({
                    title: 'Gender',
                    options: ENQ_GENDERS,
                    selected: genderInput,
                    onSelect: (val) => setGenderInput(val),
                  })
                }
              >
                <Text style={[styles.enqSelectVal, !genderInput && { color: '#64748B' }]}>
                  {genderInput || 'Select'}
                </Text>
                <Text style={styles.enqChevron}>⌄</Text>
              </TouchableOpacity>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.enqFieldLabel}>DOB</Text>
              <View style={styles.enqDateWrap}>
                <TextInput
                  style={styles.enqDateInput}
                  placeholder="DD-MM-YYYY"
                  value={dobInput}
                  onChangeText={setDobInput}
                />
                <Text style={{ fontSize: 15 }}>📅</Text>
              </View>
            </View>
          </View>

          {/* Parent Details Divider Pill */}
          <View style={styles.enqDividerRow}>
            <View style={styles.enqDividerPill}>
              <Text style={styles.enqDividerPillTxt}>Parent Details</Text>
            </View>
            <View style={styles.enqDividerLine} />
          </View>

          <Text style={styles.enqFieldLabel}>Parent Name</Text>
          <TextInput
            style={styles.enqInput}
            placeholder="Enter Name"
            value={parentNameInput}
            onChangeText={setParentNameInput}
          />

          <Text style={styles.enqFieldLabel}>Parent Contact No.</Text>
          <View style={styles.enqRowGap}>
            <TouchableOpacity
              style={styles.enqCountryBox}
              onPress={() =>
                setPickerState({
                  title: 'Parent Country Code',
                  options: ENQ_COUNTRY_CODES,
                  selected: parentPhoneCode,
                  onSelect: (val) => setParentPhoneCode(val),
                })
              }
            >
              <Text style={styles.enqSelectVal}>{parentPhoneCode}</Text>
              <Text style={styles.enqChevron}>⌄</Text>
            </TouchableOpacity>
            <TextInput
              style={[styles.enqInput, { flex: 1, marginBottom: 0 }]}
              placeholder="Enter Phone no."
              keyboardType="phone-pad"
              value={parentPhoneInput}
              onChangeText={setParentPhoneInput}
            />
          </View>

          <Text style={styles.enqFieldLabel}>Parent Email</Text>
          <TextInput
            style={styles.enqInput}
            placeholder="Enter email id"
            keyboardType="email-address"
            autoCapitalize="none"
            value={parentEmailInput}
            onChangeText={setParentEmailInput}
          />

          <Text style={styles.fieldLbl}>LEAD SOURCE</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
            {ENQ_SOURCES.map((src) => (
              <TouchableOpacity key={src} onPress={() => setSourceInput(src)} style={[styles.chip, sourceInput === src && styles.chipActive]}>
                <Text style={[styles.chipText, sourceInput === src && styles.chipTextActive]}>{src}</Text>
              </TouchableOpacity>
            ))}
          </View>

          <Text style={styles.fieldLbl}>CURRENT STATUS</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
            {ENQ_STATUSES.map((st) => (
              <TouchableOpacity key={st} onPress={() => setStatusInput(st)} style={[styles.chip, statusInput === st && styles.chipActive]}>
                <Text style={[styles.chipText, statusInput === st && styles.chipTextActive]}>{st}</Text>
              </TouchableOpacity>
            ))}
          </View>

          <Text style={styles.enqFieldLabel}>Next Follow-Up Date</Text>
          <View style={[styles.enqDateWrap, { marginBottom: 12 }]}>
            <TextInput
              style={styles.enqDateInput}
              placeholder="YYYY-MM-DD (optional)"
              value={followupInput}
              onChangeText={setFollowupInput}
            />
            <Text style={{ fontSize: 15 }}>📅</Text>
          </View>

          <Text style={styles.enqFieldLabel}>Last Conversation / Remarks</Text>
          <TextInput
            style={[styles.enqInput, { minHeight: 74, textAlignVertical: 'top', marginBottom: 16 }]}
            multiline
            placeholder="Last Conversation / Remarks..."
            value={convInput}
            onChangeText={setConvInput}
          />

          <View style={styles.enqActionRow}>
            <TouchableOpacity
              style={styles.enqCancelBtn}
              onPress={() => {
                resetForm();
                setShowForm(false);
              }}
              disabled={submitting}
            >
              <Text style={styles.enqCancelTxt}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.enqAddBtn}
              onPress={handleSave}
              disabled={submitting}
            >
              <Text style={styles.enqAddTxt}>
                {submitting ? 'Saving...' : editId ? 'Update' : 'Add'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {pickerState && (
        <Modal
          visible={true}
          transparent
          animationType="fade"
          onRequestClose={() => setPickerState(null)}
        >
          <TouchableOpacity
            style={styles.modalBackdrop}
            activeOpacity={1}
            onPress={() => setPickerState(null)}
          >
            <View style={styles.modalCard} onStartShouldSetResponder={() => true}>
              <Text style={styles.cardHeading}>{pickerState.title}</Text>
              {pickerState.options.map((opt) => {
                const active = pickerState.selected === opt;
                return (
                  <TouchableOpacity
                    key={opt}
                    style={[styles.selectorOption, active && styles.selectorOptionActive]}
                    onPress={() => {
                      pickerState.onSelect(opt);
                      setPickerState(null);
                    }}
                  >
                    <Text style={[styles.selectorOptTitle, active && { color: '#3730A3' }]}>{opt}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </TouchableOpacity>
        </Modal>
      )}

      <TextInput
        style={[styles.enqInput, { backgroundColor: '#FFFFFF', borderRadius: 8, marginBottom: 10 }]}
        placeholder="Search lead by name, phone, class, email or notes..."
        placeholderTextColor="#475569"
        value={searchQ}
        onChangeText={setSearchQ}
      />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 10 }}>
        <View style={{ flexDirection: 'row', gap: 6 }}>
          {['ALL', ...ENQ_STATUSES].map((st) => (
            <TouchableOpacity key={st} onPress={() => setStatusFilter(st)} style={[styles.chip, statusFilter === st && styles.chipActive]}>
              <Text style={[styles.chipText, statusFilter === st && styles.chipTextActive]}>{st === 'ALL' ? 'All' : st}</Text>
            </TouchableOpacity>
          ))}
        </View>
      </ScrollView>

      {loading && enquiries.length === 0 ? (
        <SkeletonCardList count={3} />
      ) : filtered.length === 0 ? (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyTitle}>No Enquiries Logged Yet</Text>
          <Text style={styles.emptySub}>Track calling &amp; walk-in leads with response history here.</Text>
        </View>
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator={true}>
          <View style={{ borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 14, overflow: 'hidden', backgroundColor: '#FFFFFF', minWidth: 680 }}>
            <View style={{ flexDirection: 'row', backgroundColor: '#F1F5F9', paddingVertical: 9, paddingHorizontal: 10, borderBottomWidth: 1, borderColor: '#CBD5E1' }}>
              <Text style={{ width: 130, fontSize: 10, fontWeight: '900', color: '#475569' }}>NAME / SOURCE</Text>
              <Text style={{ width: 110, fontSize: 10, fontWeight: '900', color: '#475569' }}>CONTACT</Text>
              <Text style={{ width: 95, fontSize: 10, fontWeight: '900', color: '#475569' }}>CLASS</Text>
              <Text style={{ width: 95, fontSize: 10, fontWeight: '900', color: '#475569' }}>STATUS</Text>
              <Text style={{ width: 185, fontSize: 10, fontWeight: '900', color: '#475569' }}>LAST CONVERSATION</Text>
              <Text style={{ width: 95, fontSize: 10, fontWeight: '900', color: '#475569', textAlign: 'right' }}>ACTION</Text>
            </View>
            {filtered.map((r) => {
              const sc = statusColor(r.status);
              return (
                <View key={r.id} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 10, paddingHorizontal: 10, borderBottomWidth: 1, borderColor: '#F1F5F9' }}>
                  <View style={{ width: 130, paddingRight: 6 }}>
                    <Text style={{ fontSize: 12, fontWeight: '800', color: '#0F172A' }}>{r.name}</Text>
                    <Text style={{ fontSize: 10, color: '#64748B' }}>
                      {r.source}{r.academic_year ? ` • ${r.academic_year}` : ''}
                    </Text>
                    {!!r.parent_name && (
                      <Text style={{ fontSize: 10, color: '#475569' }}>Parent: {r.parent_name}</Text>
                    )}
                  </View>
                  <View style={{ width: 110, paddingRight: 4 }}>
                    <Text style={{ fontSize: 11, fontWeight: '700', color: '#4F46E5' }}>{r.phone}</Text>
                    {!!r.parent_phone && (
                      <Text style={{ fontSize: 10, color: '#64748B' }}>P: {r.parent_phone}</Text>
                    )}
                  </View>
                  <Text style={{ width: 95, fontSize: 11, fontWeight: '700', color: '#334155' }}>{r.target_class || '-'}</Text>
                  <View style={{ width: 95 }}>
                    <View style={{ alignSelf: 'flex-start', backgroundColor: sc.bg, paddingHorizontal: 7, paddingVertical: 3, borderRadius: 8 }}>
                      <Text style={{ fontSize: 10, fontWeight: '800', color: sc.fg }}>{r.status}</Text>
                    </View>
                  </View>
                  <Text style={{ width: 185, fontSize: 11, color: '#475569', paddingRight: 6 }} numberOfLines={3}>
                    {r.last_conversation || 'No conversation logged'}
                  </Text>
                  <View style={{ width: 95, flexDirection: 'row', justifyContent: 'flex-end', gap: 6 }}>
                    <TouchableOpacity
                      style={styles.receiptChip}
                      onPress={() => {
                        const stuPhone = splitPhoneCode(r.phone);
                        const parPhone = splitPhoneCode(r.parent_phone);
                        setEditId(r.id);
                        setNameInput(r.name || '');
                        setPhoneCode(stuPhone.code);
                        setPhoneInput(stuPhone.number);
                        setAcademicYear(r.academic_year || '2026-27');
                        setClassInput(r.target_class || '');
                        setEmailInput(r.email || '');
                        setGenderInput(r.gender || '');
                        setDobInput(r.dob || '');
                        setParentNameInput(r.parent_name || '');
                        setParentPhoneCode(parPhone.code);
                        setParentPhoneInput(parPhone.number);
                        setParentEmailInput(r.parent_email || '');
                        setSourceInput(r.source || 'Calling');
                        setStatusInput(r.status || 'New');
                        setConvInput(r.last_conversation || '');
                        setFollowupInput(r.next_followup_date || '');
                        setShowForm(true);
                      }}
                    >
                      <Text style={styles.receiptChipText}>Edit</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.miniDelBtn} onPress={() => handleDelete(r)}>
                      <Text style={{ color: '#DC2626', fontSize: 10, fontWeight: '800' }}>Del</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              );
            })}
          </View>
        </ScrollView>
      )}
      </View>
      )}
    </ScrollView>
  );
}

const LEAVE_TYPES_LIST = ['Casual', 'Sick', 'Earned', 'Emergency', 'Unpaid'];

export function TeacherLeavesScreen({
  serverUrl,
  instituteCode,
  teacherToken,
  teacherData,
  teachersList = [],
  onLeavesUpdated,
  onAuthInvalid,
}) {
  const isAdmin = !!teacherData?.is_payroll_admin;
  const curYear = new Date().getFullYear();
  const [selectedYear, setSelectedYear] = useState(curYear);
  const [statusFilter, setStatusFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [decidingId, setDecidingId] = useState(null);

  const [availableYears, setAvailableYears] = useState([curYear]);
  const [summary, setSummary] = useState({ total_requests: 0, pending_count: 0, approved_count: 0, approved_days: 0, rejected_count: 0 });
  const [mySummary, setMySummary] = useState({ year: curYear, approved_days: 0, approved_count: 0, pending_count: 0, rejected_count: 0, taken_dates: [] });
  const [facultyTotals, setFacultyTotals] = useState([]);
  const [leaves, setLeaves] = useState([]);

  // Apply Form state
  const todayYmd = new Date().toISOString().slice(0, 10);
  const [startDateInput, setStartDateInput] = useState(todayYmd);
  const [endDateInput, setEndDateInput] = useState(todayYmd);
  const [isHalfDay, setIsHalfDay] = useState(false);
  const [leaveTypeInput, setLeaveTypeInput] = useState('Casual');
  const [reasonInput, setReasonInput] = useState('');
  const [targetTeacherId, setTargetTeacherId] = useState('');
  const [noteByLeaveId, setNoteByLeaveId] = useState({});

  const fetchLeaves = useCallback(async () => {
    const code = (instituteCode || '').trim().toLowerCase();
    if (!code) return;
    try {
      const qs = `?year=${encodeURIComponent(selectedYear)}&status=${encodeURIComponent(statusFilter)}`;
      const res = await fetchWithTimeout(`${serverUrl}/api/institutes/${code}/teacher-leaves${qs}`, {
        headers: { 'X-Teacher-Token': teacherToken || '' },
      });
      if (res.status === 401) {
        onAuthInvalid && onAuthInvalid();
        return;
      }
      if (!res.ok) return;
      const data = await res.json();
      setAvailableYears(Array.isArray(data.available_years) && data.available_years.length ? data.available_years : [curYear]);
      setSummary(data.summary || { total_requests: 0, pending_count: 0, approved_count: 0, approved_days: 0, rejected_count: 0 });
      setMySummary(data.my_yearly_summary || { year: selectedYear, approved_days: 0, approved_count: 0, pending_count: 0, rejected_count: 0, taken_dates: [] });
      setFacultyTotals(Array.isArray(data.faculty_yearly_totals) ? data.faculty_yearly_totals : []);
      setLeaves(Array.isArray(data.leaves) ? data.leaves : []);
    } catch (e) {
      // keep existing state on transient hiccup
    } finally {
      setLoading(false);
    }
  }, [serverUrl, instituteCode, teacherToken, selectedYear, statusFilter, curYear, onAuthInvalid]);

  useEffect(() => {
    fetchLeaves();
  }, [fetchLeaves]);

  const handleApplyLeave = async () => {
    const s = startDateInput.trim();
    const e = endDateInput.trim() || s;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !/^\d{4}-\d{2}-\d{2}$/.test(e)) {
      Alert.alert('Valid Dates Required', 'Enter dates in YYYY-MM-DD format (e.g. 2026-12-31).');
      return;
    }
    setSubmitting(true);
    try {
      const code = instituteCode.trim().toLowerCase();
      const payload = {
        start_date: s,
        end_date: e,
        leave_type: leaveTypeInput,
        reason: reasonInput.trim() || undefined,
        ...(isHalfDay && s === e ? { leave_days: 0.5 } : {}),
        ...(isAdmin && targetTeacherId ? { teacher_id: Number(targetTeacherId) } : {}),
      };
      const res = await fetchWithTimeout(`${serverUrl}/api/institutes/${code}/teacher-leaves`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Teacher-Token': teacherToken || '',
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || 'Could not submit leave application.');
      Alert.alert('Leave Applied', 'Your leave application has been submitted for Admin approval.');
      setReasonInput('');
      setIsHalfDay(false);
      await fetchLeaves();
      onLeavesUpdated && onLeavesUpdated();
    } catch (err) {
      Alert.alert('Error', err.message || 'Failed to apply leave.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAdminDecision = async (leaveRow, decision) => {
    setDecidingId(leaveRow.id);
    try {
      const code = instituteCode.trim().toLowerCase();
      const res = await fetchWithTimeout(`${serverUrl}/api/institutes/${code}/teacher-leaves/${leaveRow.id}/decision`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'X-Teacher-Token': teacherToken || '',
        },
        body: JSON.stringify({
          decision,
          admin_note: (noteByLeaveId[leaveRow.id] || '').trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || 'Failed to update leave status.');
      await fetchLeaves();
      onLeavesUpdated && onLeavesUpdated();
    } catch (err) {
      Alert.alert('Error', err.message || 'Failed to submit decision.');
    } finally {
      setDecidingId(null);
    }
  };

  const handleWithdraw = (leaveRow) => {
    Alert.alert(
      'Withdraw Leave Request',
      `Remove leave request for ${leaveRow.start_date}${leaveRow.end_date !== leaveRow.start_date ? ` to ${leaveRow.end_date}` : ''}?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Withdraw',
          style: 'destructive',
          onPress: async () => {
            try {
              const code = instituteCode.trim().toLowerCase();
              const res = await fetchWithTimeout(`${serverUrl}/api/institutes/${code}/teacher-leaves/${leaveRow.id}`, {
                method: 'DELETE',
                headers: { 'X-Teacher-Token': teacherToken || '' },
              });
              if (!res.ok) {
                const err = await res.json().catch(() => ({}));
                throw new Error(err.detail || 'Unable to withdraw.');
              }
              await fetchLeaves();
              onLeavesUpdated && onLeavesUpdated();
            } catch (e) {
              Alert.alert('Error', e.message || 'Unable to delete leave.');
            }
          },
        },
      ]
    );
  };

  return (
    <ScrollView
      contentContainerStyle={styles.scrollContent}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await fetchLeaves();
            setRefreshing(false);
          }}
          colors={['#7C3AED']}
        />
      }
    >
      {/* Year Picker Strip */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 10 }}>
        <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
          <Text style={{ fontSize: 11, fontWeight: '800', color: '#64748B', marginRight: 4 }}>YEAR:</Text>
          {availableYears.map((yr) => (
            <TouchableOpacity
              key={yr}
              onPress={() => setSelectedYear(yr)}
              style={[styles.chip, selectedYear === yr && styles.chipActive]}
            >
              <Text style={[styles.chipText, selectedYear === yr && styles.chipTextActive]}>{yr}</Text>
            </TouchableOpacity>
          ))}
        </View>
      </ScrollView>

      {/* Yearly Summary KPI Strip */}
      <View style={styles.kpiRow}>
        <View style={styles.kpiBox}>
          <Text style={styles.kpiLbl} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
            {isAdmin ? 'PENDING' : 'MY PENDING'}
          </Text>
          <Text style={[styles.kpiVal, { color: '#D97706' }]}>
            {isAdmin ? (summary.pending_count || 0) : (mySummary.pending_count || 0)}
          </Text>
        </View>
        <View style={styles.kpiBox}>
          <Text style={styles.kpiLbl} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
            {isAdmin ? `APPROVED (${selectedYear})` : `TAKEN (${selectedYear})`}
          </Text>
          <Text style={[styles.kpiVal, { color: '#059669' }]}>
            {isAdmin ? `${summary.approved_days || 0}d` : `${mySummary.approved_days || 0}d`}
          </Text>
        </View>
        <View style={styles.kpiBox}>
          <Text style={styles.kpiLbl} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>REQUESTS</Text>
          <Text style={[styles.kpiVal, { color: '#4338CA' }]}>
            {isAdmin ? (summary.approved_count || 0) : (mySummary.approved_count || 0)}
          </Text>
        </View>
      </View>

      {/* Apply Leave Form */}
      <View style={styles.formCard}>
        <Text style={styles.cardHeading}>Apply for Leave</Text>
        <Text style={[styles.emptySub, { textAlign: 'left', marginTop: -4, marginBottom: 10 }]}>
          Every leave application requires Admin approval. Approved days are recorded in your annual history.
        </Text>

        {isAdmin && teachersList.length > 0 && (
          <View style={{ marginBottom: 10 }}>
            <Text style={styles.fieldLbl}>FACULTY MEMBER (LEAVE BLANK FOR SELF)</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View style={{ flexDirection: 'row', gap: 6 }}>
                <TouchableOpacity
                  onPress={() => setTargetTeacherId('')}
                  style={[styles.chip, !targetTeacherId && styles.chipActive]}
                >
                  <Text style={[styles.chipText, !targetTeacherId && styles.chipTextActive]}>Myself ({teacherData?.name})</Text>
                </TouchableOpacity>
                {teachersList.map((ft) => (
                  <TouchableOpacity
                    key={ft.id}
                    onPress={() => setTargetTeacherId(String(ft.id))}
                    style={[styles.chip, targetTeacherId === String(ft.id) && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, targetTeacherId === String(ft.id) && styles.chipTextActive]}>{ft.name}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </ScrollView>
          </View>
        )}

        <Text style={styles.fieldLbl}>LEAVE TYPE</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 10 }}>
          <View style={{ flexDirection: 'row', gap: 6 }}>
            {LEAVE_TYPES_LIST.map((lt) => (
              <TouchableOpacity
                key={lt}
                onPress={() => setLeaveTypeInput(lt)}
                style={[styles.chip, leaveTypeInput === lt && styles.chipActive]}
              >
                <Text style={[styles.chipText, leaveTypeInput === lt && styles.chipTextActive]}>{lt}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </ScrollView>

        <View style={styles.row2}>
          <View style={{ flex: 1 }}>
            <Text style={styles.fieldLbl}>FROM DATE (YYYY-MM-DD)</Text>
            <TextInput
              style={styles.input}
              placeholder="2026-12-31"
              value={startDateInput}
              onChangeText={(v) => {
                setStartDateInput(v);
                if (!endDateInput || endDateInput < v) setEndDateInput(v);
              }}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.fieldLbl}>TO DATE (YYYY-MM-DD)</Text>
            <TextInput
              style={styles.input}
              placeholder="2026-12-31"
              value={endDateInput}
              onChangeText={setEndDateInput}
            />
          </View>
        </View>

        {startDateInput.trim() === endDateInput.trim() && (
          <TouchableOpacity
            onPress={() => setIsHalfDay((prev) => !prev)}
            style={[styles.chip, { alignSelf: 'flex-start', marginBottom: 10 }, isHalfDay && styles.chipActive]}
          >
            <Text style={[styles.chipText, isHalfDay && styles.chipTextActive]}>
              {isHalfDay ? '✓ Half Day (0.5 day)' : 'Half Day (0.5 day)'}
            </Text>
          </TouchableOpacity>
        )}

        <Text style={styles.fieldLbl}>REASON / NOTE</Text>
        <TextInput
          style={[styles.input, { minHeight: 54, textAlignVertical: 'top' }]}
          multiline
          placeholder="e.g. Family function, medical checkup..."
          value={reasonInput}
          onChangeText={setReasonInput}
        />

        <TouchableOpacity
          style={[styles.primaryBtn, { backgroundColor: '#7C3AED' }, submitting && { opacity: 0.6 }]}
          onPress={handleApplyLeave}
          disabled={submitting}
        >
          {submitting ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.primaryBtnText}>Submit Leave for Admin Approval</Text>}
        </TouchableOpacity>
      </View>

      {/* Yearly Leave Record: When Leave Taken & How Many in Year */}
      <View style={styles.formCard}>
        <Text style={styles.cardHeading}>Annual Leave Record ({selectedYear})</Text>
        {isAdmin ? (
          facultyTotals.length === 0 ? (
            <Text style={styles.emptySub}>No faculty records for {selectedYear}.</Text>
          ) : (
            facultyTotals.map((ft) => (
              <View key={ft.teacher_id} style={{ borderTopWidth: 1, borderTopColor: '#F1F5F9', paddingTop: 10, marginTop: 8 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={{ fontSize: 13, fontWeight: '800', color: '#0F172A' }}>{ft.teacher_name}</Text>
                  <View style={{ flexDirection: 'row', gap: 6 }}>
                    {ft.pending_count > 0 && (
                      <View style={[styles.badge, { backgroundColor: '#FEF3C7' }]}>
                        <Text style={[styles.badgeTxt, { color: '#B45309' }]}>{ft.pending_count} PENDING</Text>
                      </View>
                    )}
                    <View style={[styles.badge, { backgroundColor: '#DCFCE7' }]}>
                      <Text style={[styles.badgeTxt, { color: '#166534' }]}>
                        {ft.approved_days}d in {selectedYear} ({ft.approved_count})
                      </Text>
                    </View>
                  </View>
                </View>
                {Array.isArray(ft.taken_dates) && ft.taken_dates.length > 0 ? (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                    {ft.taken_dates.map((td) => (
                      <View key={td.id} style={{ backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4 }}>
                        <Text style={{ fontSize: 11, fontWeight: '700', color: '#334155' }}>
                          {td.start_date}{td.end_date !== td.start_date ? ` → ${td.end_date}` : ''} • {td.leave_days}d ({td.leave_type})
                        </Text>
                      </View>
                    ))}
                  </View>
                ) : (
                  <Text style={{ fontSize: 11, color: '#64748B', marginTop: 3 }}>No approved leaves taken in {selectedYear}.</Text>
                )}
              </View>
            ))
          )
        ) : (
          <View>
            <Text style={{ fontSize: 12, fontWeight: '700', color: '#334155', marginBottom: 6 }}>
              Total Approved in {selectedYear}: {mySummary.approved_days || 0} days ({mySummary.approved_count || 0} requests)
            </Text>
            {Array.isArray(mySummary.taken_dates) && mySummary.taken_dates.length > 0 ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {mySummary.taken_dates.map((td) => (
                  <View key={td.id} style={{ backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 5 }}>
                    <Text style={{ fontSize: 11, fontWeight: '700', color: '#334155' }}>
                      {td.start_date}{td.end_date !== td.start_date ? ` → ${td.end_date}` : ''} • {td.leave_days}d ({td.leave_type})
                    </Text>
                  </View>
                ))}
              </View>
            ) : (
              <Text style={{ fontSize: 11, color: '#64748B' }}>No approved leaves recorded for {selectedYear}.</Text>
            )}
          </View>
        )}
      </View>

      {/* Filter & Applications List */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 10 }}>
        <View style={{ flexDirection: 'row', gap: 6 }}>
          {['all', 'pending', 'approved', 'rejected'].map((st) => (
            <TouchableOpacity
              key={st}
              onPress={() => setStatusFilter(st)}
              style={[styles.chip, statusFilter === st && styles.chipActive]}
            >
              <Text style={[styles.chipText, statusFilter === st && styles.chipTextActive]}>
                {st.toUpperCase()}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </ScrollView>

      {loading && leaves.length === 0 ? (
        <SkeletonCardList count={3} />
      ) : leaves.length === 0 ? (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyTitle}>No Leave Applications</Text>
          <Text style={styles.emptySub}>Leave requests for {selectedYear} will appear here.</Text>
        </View>
      ) : (
        leaves.map((lv) => {
          const isPending = lv.status === 'pending';
          const isApproved = lv.status === 'approved';
          const badgeBg = isPending ? '#FEF3C7' : isApproved ? '#DCFCE7' : '#FEE2E2';
          const badgeColor = isPending ? '#B45309' : isApproved ? '#166534' : '#B91C1C';
          return (
            <View key={lv.id} style={styles.itemCard}>
              <View style={styles.rowBetween}>
                <View style={{ flex: 1, marginRight: 8 }}>
                  <Text style={styles.cardTitle}>{lv.teacher_name}</Text>
                  <Text style={styles.cardSub}>
                    {lv.start_date}{lv.end_date !== lv.start_date ? ` → ${lv.end_date}` : ''} • {lv.leave_days} day(s) • {lv.leave_type}
                  </Text>
                </View>
                <View style={[styles.badge, { backgroundColor: badgeBg }]}>
                  <Text style={[styles.badgeTxt, { color: badgeColor }]}>{lv.status.toUpperCase()}</Text>
                </View>
              </View>
              {!!lv.reason && (
                <Text style={{ fontSize: 12, color: '#334155', marginTop: 6 }}>Reason: {lv.reason}</Text>
              )}
              {!!lv.reviewed_by_name && (
                <Text style={{ fontSize: 11, color: '#64748B', marginTop: 4 }}>
                  {isApproved ? 'Approved' : 'Rejected'} by {lv.reviewed_by_name}
                  {lv.reviewed_at ? ` • ${lv.reviewed_at}` : ''}
                  {lv.admin_note ? ` — "${lv.admin_note}"` : ''}
                </Text>
              )}

              {isAdmin && isPending && (
                <View style={{ marginTop: 10 }}>
                  <TextInput
                    style={[styles.input, { marginBottom: 8 }]}
                    placeholder="Optional admin remark..."
                    value={noteByLeaveId[lv.id] || ''}
                    onChangeText={(txt) => setNoteByLeaveId((prev) => ({ ...prev, [lv.id]: txt }))}
                  />
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <TouchableOpacity
                      style={[styles.primaryBtn, { flex: 1, backgroundColor: '#059669', marginTop: 0, paddingVertical: 9 }]}
                      disabled={decidingId === lv.id}
                      onPress={() => handleAdminDecision(lv, 'approved')}
                    >
                      <Text style={styles.primaryBtnText}>{decidingId === lv.id ? '...' : 'Approve Leave'}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.primaryBtn, { flex: 1, backgroundColor: '#DC2626', marginTop: 0, paddingVertical: 9 }]}
                      disabled={decidingId === lv.id}
                      onPress={() => handleAdminDecision(lv, 'rejected')}
                    >
                      <Text style={styles.primaryBtnText}>Reject</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}

              {!isAdmin && isPending && (
                <View style={{ flexDirection: 'row', justifyContent: 'flex-end', marginTop: 8 }}>
                  <TouchableOpacity style={styles.miniDelBtn} onPress={() => handleWithdraw(lv)}>
                    <Text style={{ color: '#DC2626', fontSize: 11, fontWeight: '800' }}>Withdraw</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          );
        })
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scrollContent: { padding: 16, paddingBottom: 40 },
  kpiRow: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  kpiBox: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    paddingVertical: 10,
    paddingHorizontal: 7,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  kpiLbl: { fontSize: 8.5, fontWeight: '800', color: '#64748B', letterSpacing: 0.2 },
  kpiVal: { fontSize: 15, fontWeight: '900', color: '#0F172A', marginTop: 2 },
  actionRow: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  primaryBtn: {
    backgroundColor: '#4F46E5',
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 14,
    alignItems: 'center',
  },
  successBtn: {
    backgroundColor: '#059669',
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 14,
    alignItems: 'center',
  },
  secondaryBtn: {
    backgroundColor: '#F1F5F9',
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 14,
    alignItems: 'center',
  },
  amberBtn: {
    backgroundColor: '#FEF3C7',
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: '#FCD34D',
    justifyContent: 'center',
  },
  primaryBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  amberBtnText: { color: '#92400E', fontSize: 12, fontWeight: '800' },
  formCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 14,
  },
  cardHeading: { fontSize: 15, fontWeight: '800', color: '#0F172A', marginBottom: 10 },
  fieldLbl: { fontSize: 10, fontWeight: '800', color: '#64748B', marginBottom: 4, letterSpacing: 0.4 },
  input: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 11,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13,
    color: '#0F172A',
    marginBottom: 9,
  },
  twoCol: { flexDirection: 'row', gap: 8 },
  subBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 10,
  },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  chipActive: { backgroundColor: '#EEF2FF', borderColor: '#4F46E5' },
  chipText: { fontSize: 11, fontWeight: '700', color: '#475569' },
  chipTextActive: { color: '#3730A3', fontWeight: '800' },
  modeBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
    alignItems: 'center',
  },
  modeBtnActive: { backgroundColor: '#EEF2FF', borderColor: '#4F46E5' },
  modeBtnText: { fontSize: 12, fontWeight: '700', color: '#475569' },
  modeBtnTextActive: { color: '#3730A3', fontWeight: '800' },
  authBanner: {
    borderRadius: 14,
    padding: 11,
    borderWidth: 1,
    marginBottom: 12,
  },
  itemCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 13,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 10,
  },
  itemHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  itemTitle: { fontSize: 14, fontWeight: '800', color: '#0F172A' },
  itemSub: { fontSize: 11, color: '#64748B', marginTop: 2 },
  badge: { borderRadius: 10, paddingHorizontal: 8, paddingVertical: 3 },
  instRow: {
    marginTop: 7,
    padding: 8,
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    flexDirection: 'row',
    alignItems: 'center',
  },
  miniPayBtn: {
    backgroundColor: '#4F46E5',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  miniGreenBtn: {
    backgroundColor: '#059669',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  miniDelBtn: {
    backgroundColor: '#FEF2F2',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  receiptChip: {
    backgroundColor: '#EEF2FF',
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  receiptChipText: { fontSize: 11, fontWeight: '700', color: '#3730A3' },
  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  emptyTitle: { fontSize: 14, fontWeight: '800', color: '#1E293B' },
  emptySub: { fontSize: 12, color: '#64748B', textAlign: 'center', marginTop: 4 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15,23,42,0.55)',
    justifyContent: 'center',
    padding: 18,
  },
  modalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 22,
    padding: 18,
  },
  brandingStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 11,
    borderWidth: 1,
    borderColor: '#C7D2FE',
    marginBottom: 12,
  },
  brandingLogoImg: {
    width: 38,
    height: 38,
    borderRadius: 9,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  brandingLogoFallback: {
    width: 38,
    height: 38,
    borderRadius: 9,
    backgroundColor: '#4338CA',
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandingLogoFallbackTxt: { color: '#FFFFFF', fontSize: 16, fontWeight: '900' },
  brandingTitle: { fontSize: 13, fontWeight: '800', color: '#0F172A' },
  brandingSub: { fontSize: 11, color: '#64748B', marginTop: 1 },
  brandingEditBtn: { fontSize: 11, fontWeight: '800', color: '#4F46E5', marginLeft: 8 },
  selectorTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 11,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  selectorValueTxt: { fontSize: 13, fontWeight: '700', color: '#0F172A', flex: 1, marginRight: 8 },
  selectorArrow: { fontSize: 11, color: '#64748B' },
  selectorOption: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 11,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 7,
    backgroundColor: '#FFFFFF',
  },
  selectorOptionActive: { borderColor: '#4F46E5', backgroundColor: '#EEF2FF' },
  selectorOptTitle: { fontSize: 13, fontWeight: '800', color: '#0F172A' },
  selectorOptSub: { fontSize: 11, color: '#64748B', marginTop: 1 },
  receiptActionBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  pdfBtnSmall: {
    backgroundColor: '#DC2626',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  pdfBtnSmallTxt: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  enqFormCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 14,
  },
  enqHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingBottom: 12,
    marginBottom: 12,
    borderBottomWidth: 1,
    borderColor: '#F1F5F9',
  },
  enqHeaderTitle: { fontSize: 16, fontWeight: '700', color: '#0F172A' },
  enqFieldLabel: { fontSize: 13, fontWeight: '600', color: '#3B6E9C', marginBottom: 6 },
  enqInput: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 5,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: '#0F172A',
    marginBottom: 12,
  },
  enqRowGap: { flexDirection: 'row', gap: 10, marginBottom: 12, alignItems: 'center' },
  enqCountryBox: {
    width: 108,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 5,
    paddingHorizontal: 10,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  enqSelectBox: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 5,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  enqSelectVal: { fontSize: 14, fontWeight: '500', color: '#0F172A' },
  enqChevron: { fontSize: 16, color: '#64748B', fontWeight: '700', marginTop: -4 },
  enqDateWrap: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 5,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  enqDateInput: {
    flex: 1,
    paddingVertical: 10,
    fontSize: 14,
    color: '#0F172A',
  },
  enqDividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
    marginBottom: 14,
  },
  enqDividerPill: {
    backgroundColor: '#D9DDE3',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 5,
  },
  enqDividerPillTxt: { fontSize: 12, fontWeight: '600', color: '#1E293B' },
  enqDividerLine: { flex: 1, height: 1, backgroundColor: '#E2E8F0', marginLeft: 8 },
  enqActionRow: { flexDirection: 'row', gap: 12, marginTop: 4 },
  enqCancelBtn: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderWidth: 1.2,
    borderColor: '#60A5FA',
    borderRadius: 6,
    paddingVertical: 12,
    alignItems: 'center',
  },
  enqCancelTxt: { color: '#3B82F6', fontSize: 15, fontWeight: '700' },
  enqAddBtn: {
    flex: 1,
    backgroundColor: '#3B82F6',
    borderRadius: 6,
    paddingVertical: 12,
    alignItems: 'center',
  },
  enqAddTxt: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
});
