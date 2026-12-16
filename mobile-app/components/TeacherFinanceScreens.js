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
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

function todayYmd() {
  return new Date().toISOString().slice(0, 10);
}

function addDaysYmd(baseYmd, days) {
  const d = new Date((baseYmd || todayYmd()) + 'T00:00:00');
  if (isNaN(d.getTime())) return todayYmd();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

const INSTALLMENT_FREQUENCIES = [
  { key: 'MONTHLY', label: 'Monthly', subtitle: 'Every 1 mo', stepMonths: 1, defaultCount: 6, titlePrefix: 'Month' },
  { key: 'QUARTERLY', label: 'Quarterly', subtitle: 'Every 3 mo', stepMonths: 3, defaultCount: 4, titlePrefix: 'Quarter' },
  { key: 'TRI_ANNUALLY', label: 'Tri-Annually', subtitle: 'Every 4 mo', stepMonths: 4, defaultCount: 3, titlePrefix: 'Tri-Annual' },
  { key: 'BI_ANNUALLY', label: 'Bi-Annually', subtitle: 'Every 6 mo', stepMonths: 6, defaultCount: 2, titlePrefix: 'Half-Year' },
];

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

  const filtered = (options || []).filter((opt) => {
    const q = query.trim().toLowerCase();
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
  const [discount, setDiscount] = useState('0');
  const [paymentMode, setPaymentMode] = useState('FULL'); // 'FULL' | 'INSTALLMENT'
  const [installmentFreq, setInstallmentFreq] = useState('MONTHLY');
  const [downPayment, setDownPayment] = useState('0');
  const [splitCount, setSplitCount] = useState('3');
  const [firstDueDate, setFirstDueDate] = useState(addDaysYmd(todayYmd(), 30));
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

  const handleSelectFrequency = (freqKey) => {
    setInstallmentFreq(freqKey);
    const cfg = getFrequencyConfig(freqKey);
    setSplitCount(String(cfg.defaultCount));
  };

  const buildAutoInstallments = () => {
    const net = Math.max(0, (parseFloat(totalFee) || 0) - (parseFloat(discount) || 0));
    const down = Math.max(0, parseFloat(downPayment) || 0);
    const rem = Math.max(0, net - down);
    if (rem <= 0.01) return [];
    const cfg = getFrequencyConfig(installmentFreq);
    const cnt = Math.max(1, Math.min(24, parseInt(splitCount || '1', 10)));
    const each = Math.floor((rem / cnt) * 100) / 100;
    let acc = 0;
    const rows = [];
    for (let i = 0; i < cnt; i++) {
      const amt = i === cnt - 1 ? Math.round((rem - acc) * 100) / 100 : each;
      acc += amt;
      rows.push({
        title: `${cfg.titlePrefix} ${i + 1}`,
        amount: amt,
        due_date: addMonthsYmd(firstDueDate || todayYmd(), i * cfg.stepMonths),
      });
    }
    return rows;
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
      const body = {
        student_id: selectedStudentId,
        course_name: courseName.trim(),
        admission_date: admissionDate || todayYmd(),
        total_fee: parseFloat(totalFee),
        discount: parseFloat(discount || '0'),
        payment_mode: paymentMode,
        down_payment: paymentMode === 'INSTALLMENT' ? parseFloat(downPayment || '0') : 0,
        payment_method: payMethod,
        transaction_ref: txnRef.trim() || null,
        installments: paymentMode === 'INSTALLMENT' ? buildAutoInstallments() : null,
      };
      const res = await fetch(`${serverUrl}/api/institutes/${instituteCode}/billing/plans`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'Failed to create course plan');
      setShowCreateForm(false);
      setCourseName('');
      setTotalFee('');
      setDiscount('0');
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

  const openReceiptPdf = (plan, receipt) => {
    const path =
      receipt.pdf_url ||
      `/api/institutes/${instituteCode}/billing/plans/${plan.id}/receipts/${receipt.id}/pdf`;
    const url = `${serverUrl}${path}?token=${encodeURIComponent(teacherToken || '')}`;
    Linking.openURL(url).catch(() =>
      Alert.alert('PDF Error', 'Could not open PDF viewer on this device.')
    );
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

      {/* KPI Summary */}
      <View style={styles.kpiRow}>
        <View style={styles.kpiBox}>
          <Text style={styles.kpiLbl}>BILLED</Text>
          <Text style={styles.kpiVal}>₹{Number(summary.total_billed || 0).toLocaleString()}</Text>
        </View>
        <View style={styles.kpiBox}>
          <Text style={styles.kpiLbl}>COLLECTED</Text>
          <Text style={[styles.kpiVal, { color: '#059669' }]}>
            ₹{Number(summary.total_collected || 0).toLocaleString()}
          </Text>
        </View>
        <View style={styles.kpiBox}>
          <Text style={styles.kpiLbl}>PENDING</Text>
          <Text style={[styles.kpiVal, { color: '#DC2626' }]}>
            ₹{Number(summary.total_pending || 0).toLocaleString()}
          </Text>
        </View>
      </View>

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
                placeholder="45000"
                value={totalFee}
                onChangeText={setTotalFee}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.fieldLbl}>DISCOUNT (₹)</Text>
              <TextInput
                style={styles.input}
                keyboardType="numeric"
                placeholder="0"
                value={discount}
                onChangeText={setDiscount}
              />
            </View>
          </View>

          <Text style={styles.fieldLbl}>PAYMENT MODE</Text>
          <View style={[styles.twoCol, { marginBottom: 10 }]}>
            {['FULL', 'INSTALLMENT'].map((m) => (
              <TouchableOpacity
                key={m}
                onPress={() => setPaymentMode(m)}
                style={[styles.modeBtn, paymentMode === m && styles.modeBtnActive]}
              >
                <Text style={[styles.modeBtnText, paymentMode === m && styles.modeBtnTextActive]}>
                  {m === 'FULL' ? 'Full Payment' : 'Installments'}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          {paymentMode === 'INSTALLMENT' && (
            <View style={styles.subBox}>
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
                  <Text style={styles.fieldLbl}>PAID TODAY (₹)</Text>
                  <TextInput
                    style={styles.input}
                    keyboardType="numeric"
                    value={downPayment}
                    onChangeText={setDownPayment}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.fieldLbl}>INSTALLMENTS</Text>
                  <TextInput
                    style={styles.input}
                    keyboardType="numeric"
                    value={splitCount}
                    onChangeText={setSplitCount}
                  />
                </View>
              </View>
              <Text style={styles.fieldLbl}>FIRST DUE DATE (YYYY-MM-DD)</Text>
              <TextInput
                style={styles.input}
                placeholder="2026-12-30"
                value={firstDueDate}
                onChangeText={setFirstDueDate}
              />
              {(() => {
                const previewRows = buildAutoInstallments();
                if (previewRows.length === 0) {
                  return (
                    <Text style={{ fontSize: 11, color: '#059669', fontWeight: '700' }}>
                      Enter total fee above paid-today amount to preview scheduled installments.
                    </Text>
                  );
                }
                return (
                  <View style={{ marginTop: 4, gap: 4 }}>
                    <Text style={styles.fieldLbl}>
                      SCHEDULE PREVIEW ({previewRows.length} × {getFrequencyConfig(installmentFreq).label.toUpperCase()})
                    </Text>
                    {previewRows.map((row, idx) => (
                      <View
                        key={idx}
                        style={{
                          flexDirection: 'row',
                          justifyContent: 'space-between',
                          backgroundColor: '#FFFFFF',
                          borderWidth: 1,
                          borderColor: '#E2E8F0',
                          borderRadius: 8,
                          paddingHorizontal: 9,
                          paddingVertical: 6,
                        }}
                      >
                        <Text style={{ fontSize: 11, fontWeight: '700', color: '#334155' }}>
                          {row.title} • {row.due_date}
                        </Text>
                        <Text style={{ fontSize: 11, fontWeight: '800', color: '#4F46E5' }}>
                          ₹{Number(row.amount).toLocaleString()}
                        </Text>
                      </View>
                    ))}
                  </View>
                );
              })()}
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
        <ActivityIndicator color="#4F46E5" style={{ marginVertical: 24 }} />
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
  const [summary, setSummary] = useState({});
  const [canGenerate, setCanGenerate] = useState(false);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [showForm, setShowForm] = useState(false);

  const [selectedTeacherId, setSelectedTeacherId] = useState(teachersList[0]?.id || null);
  const [payMonth, setPayMonth] = useState(todayYmd().slice(0, 7));
  const [baseSalary, setBaseSalary] = useState('');
  const [allowances, setAllowances] = useState('0');
  const [bonus, setBonus] = useState('0');
  const [deductions, setDeductions] = useState('0');
  const [payStatus, setPayStatus] = useState('PAID');
  const [payMethod, setPayMethod] = useState('Bank Transfer');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!selectedTeacherId && teachersList.length > 0) {
      setSelectedTeacherId(teachersList[0].id);
    }
  }, [teachersList, selectedTeacherId]);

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

  const handleGenerate = async () => {
    if (!selectedTeacherId || !baseSalary) {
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
          base_salary: parseFloat(baseSalary),
          allowances: parseFloat(allowances || '0'),
          bonus: parseFloat(bonus || '0'),
          deductions: parseFloat(deductions || '0'),
          payment_status: payStatus,
          payment_method: payMethod,
          payment_date: todayYmd(),
          notes: notes.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'Failed to issue payslip');
      setShowForm(false);
      setBaseSalary('');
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

  const openPayslipPdf = (p) => {
    const path = p.pdf_url || `/api/institutes/${instituteCode}/faculty-payslips/${p.id}/pdf`;
    const url = `${serverUrl}${path}?token=${encodeURIComponent(teacherToken || '')}`;
    Linking.openURL(url).catch(() =>
      Alert.alert('PDF Error', 'Could not open PDF viewer on this device.')
    );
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

      {canGenerate && (
        <TouchableOpacity
          style={[styles.successBtn, { marginBottom: 12 }]}
          onPress={() => setShowForm(!showForm)}
        >
          <Text style={styles.primaryBtnText}>
            {showForm ? 'Hide Payslip Form' : '+ Generate Faculty Payslip'}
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
            options={teachersList.map((t) => ({
              value: t.id,
              label: t.name,
              subLabel: `${t.phone} • ${t.subject || 'Faculty'}`,
            }))}
            onSelect={(id) => setSelectedTeacherId(id)}
          />

          <View style={styles.twoCol}>
            <View style={{ flex: 1 }}>
              <Text style={styles.fieldLbl}>PAY MONTH (YYYY-MM)</Text>
              <TextInput style={styles.input} value={payMonth} onChangeText={setPayMonth} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.fieldLbl}>BASE SALARY (₹) *</Text>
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
              <Text style={styles.fieldLbl}>DEDUCTIONS (₹)</Text>
              <TextInput
                style={styles.input}
                keyboardType="numeric"
                value={deductions}
                onChangeText={setDeductions}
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
        <ActivityIndicator color="#059669" style={{ marginVertical: 24 }} />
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
  const [summary, setSummary] = useState({});
  const [filterGroup, setFilterGroup] = useState('ALL');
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
      const res = await fetch(
        `${serverUrl}/api/institutes/${instituteCode}/expenses?group=${filterGroup}`,
        { headers: { 'X-Teacher-Token': teacherToken } }
      );
      if (res.status === 401) {
        onAuthInvalid && onAuthInvalid();
        return;
      }
      const data = await res.json();
      setExpenses(data.expenses || []);
      setSummary(data.summary || {});
    } catch (e) {
      Alert.alert('Error', 'Unable to load expenses.');
    } finally {
      setLoading(false);
    }
  }, [serverUrl, instituteCode, teacherToken, filterGroup, onAuthInvalid]);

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

      <View style={{ flexDirection: 'row', gap: 6, marginBottom: 12 }}>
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
        <ActivityIndicator color="#DB2777" style={{ marginVertical: 24 }} />
      ) : expenses.length === 0 ? (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyTitle}>No Expenses Logged Yet</Text>
          <Text style={styles.emptySub}>Track center overhead and marketing spend separately.</Text>
        </View>
      ) : (
        expenses.map((e) => (
          <View key={e.id} style={styles.itemCard}>
            <View style={styles.itemHeader}>
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <View
                    style={[
                      styles.badge,
                      {
                        backgroundColor: e.expense_group === 'MARKETING' ? '#FCE7F3' : '#EEF2FF',
                      },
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
        ))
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
    padding: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  kpiLbl: { fontSize: 9, fontWeight: '800', color: '#64748B', letterSpacing: 0.4 },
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
});
