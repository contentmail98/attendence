import React, { useState } from 'react';
import {
  Alert,
  Linking,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  AnimatedEntrance,
  AnimatedProgressBar,
  LivePulseBadge,
} from './AnimatedPrimitives';
import { downloadAndOpenMaskedDocument } from './maskedDownloader';

/**
 * Parent-only Course Billing Countdown & Receipts View.
 * Renders NOTHING (returns null) if the institute/student has no billing plans.
 */
export default function ParentBillingCard({
  billing,
  instituteName,
  serverUrl,
  parentPhone,
}) {
  const [modalVisible, setModalVisible] = useState(false);

  if (!billing || !billing.has_billing) {
    return null;
  }

  const upcoming = billing.upcoming_due;
  const showDueCountdown = !!(upcoming && upcoming.show_on_landing);
  const urgent = !!(upcoming && upcoming.days_remaining <= 3);
  const totalFeeVal = Math.max(1, Number(billing.total_fee || 0));
  const paidPct = Math.min(100, Math.round((Number(billing.total_paid || 0) / totalFeeVal) * 100));

  return (
    <AnimatedEntrance delay={110}>
      {showDueCountdown ? (
        <TouchableOpacity
          activeOpacity={0.85}
          onPress={() => setModalVisible(true)}
          style={[
            styles.countdownCard,
            urgent ? styles.countdownCardUrgent : styles.countdownCardWarn,
          ]}
        >
          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <LivePulseBadge color={urgent ? '#DC2626' : '#D97706'} size={7} />
              <Text style={[styles.eyebrow, { color: urgent ? '#B91C1C' : '#B45309' }]}>
                COURSE INSTALLMENT REMINDER
              </Text>
            </View>
            <Text style={styles.countdownTitle}>
              {upcoming.countdown_label} • ₹{Number(upcoming.remaining_amount).toLocaleString()}
            </Text>
            <Text style={styles.countdownSub}>
              {upcoming.title} • Due Date: {upcoming.due_date}
            </Text>
            <AnimatedProgressBar
              percent={paidPct}
              color={urgent ? '#DC2626' : '#D97706'}
              trackColor="rgba(0,0,0,0.08)"
              height={5}
              style={{ marginTop: 8 }}
            />
          </View>
          <View style={[styles.pillBtn, { borderColor: urgent ? '#FCA5A5' : '#FCD34D' }]}>
            <Text style={[styles.pillBtnText, { color: urgent ? '#B91C1C' : '#B45309' }]}>
              Payslips ›
            </Text>
          </View>
        </TouchableOpacity>
      ) : (
        <TouchableOpacity
          activeOpacity={0.85}
          onPress={() => setModalVisible(true)}
          style={styles.compactCard}
        >
          <View style={{ flex: 1 }}>
            <Text style={styles.compactTitle}>
              {billing.paid_in_full
                ? 'Course Fee Paid in Full'
                : `Course Fee Plan Active • Due ₹${Number(billing.balance_due || 0).toLocaleString()}`}
            </Text>
            <Text style={styles.compactSub}>Tap to view schedule & admission payslips</Text>
            <AnimatedProgressBar
              percent={paidPct}
              color="#059669"
              trackColor="#E2E8F0"
              height={5}
              style={{ marginTop: 8 }}
            />
          </View>
          <Text style={styles.compactAction}>View ›</Text>
        </TouchableOpacity>
      )}

      <Modal
        visible={modalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setModalVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.modalTitle}>Course Fees & Payslips</Text>
                <Text style={styles.modalSub}>
                  {billing.student_name} • Paid ₹{Number(billing.total_paid || 0).toLocaleString()} / ₹
                  {Number(billing.total_fee || 0).toLocaleString()}
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setModalVisible(false)}
                style={styles.closeBtn}
              >
                <Text style={styles.closeBtnText}>✕</Text>
              </TouchableOpacity>
            </View>

            <ScrollView style={{ maxHeight: 520 }} showsVerticalScrollIndicator>
              {(billing.plans || []).map((plan) => (
                <View key={plan.id} style={styles.planBox}>
                  <View style={styles.planRow}>
                    <Text style={styles.planCourse}>{plan.course_name}</Text>
                    <View
                      style={[
                        styles.statusBadge,
                        { backgroundColor: plan.paid_in_full ? '#DCFCE7' : '#FEF3C7' },
                      ]}
                    >
                      <Text
                        style={{
                          fontSize: 10,
                          fontWeight: '800',
                          color: plan.paid_in_full ? '#166534' : '#92400E',
                        }}
                      >
                        {plan.paid_in_full
                          ? 'PAID IN FULL'
                          : `DUE ₹${Number(plan.balance_due).toLocaleString()}`}
                      </Text>
                    </View>
                  </View>

                  <Text style={styles.planMeta}>
                    Admission: {plan.admission_date} • Net Fee: ₹{Number(plan.net_fee).toLocaleString()}
                    {(plan.payment_mode === 'MONTHLY' || (plan.notes || '').includes('Monthly Payment System')) ? ' • Monthly Payment System' : ''}
                  </Text>

                  {(plan.installments || []).map((inst) => (
                    <View key={inst.id} style={styles.instRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.instTitle}>{inst.title}</Text>
                        <Text style={styles.instDue}>Due: {inst.due_date}</Text>
                      </View>
                      <View style={{ alignItems: 'flex-end' }}>
                        <Text style={styles.instAmt}>₹{Number(inst.amount).toLocaleString()}</Text>
                        <Text
                          style={{
                            fontSize: 10,
                            fontWeight: '800',
                            color: inst.status === 'PAID' ? '#059669' : '#D97706',
                          }}
                        >
                          {inst.status}
                          {inst.status !== 'PAID' && inst.days_remaining <= 15
                            ? ` (${inst.days_remaining <= 0 ? 'Due!' : inst.days_remaining + 'd left'})`
                            : ''}
                        </Text>
                      </View>
                    </View>
                  ))}

                  {(plan.receipts || []).length > 0 && (
                    <View style={styles.receiptsBlock}>
                      <Text style={styles.receiptsHeading}>GENERATED PAYSLIPS / RECEIPTS</Text>
                      {plan.receipts.map((rcpt) => (
                        <View key={rcpt.id} style={styles.receiptRow}>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.receiptNo}>{rcpt.receipt_no}</Text>
                            <Text style={styles.receiptMeta}>
                              {rcpt.payment_date} • {rcpt.payment_method}
                              {rcpt.transaction_ref ? ` (${rcpt.transaction_ref})` : ''}
                            </Text>
                          </View>
                          <Text style={styles.receiptAmt}>
                            ₹{Number(rcpt.amount_paid).toLocaleString()}
                          </Text>
                          {!!(serverUrl && rcpt.pdf_url && parentPhone) && (
                            <TouchableOpacity
                              style={[styles.shareBtn, { backgroundColor: '#DC2626', marginLeft: 6 }]}
                              onPress={async () => {
                                const url = `${serverUrl}${rcpt.pdf_url}?parent_phone=${encodeURIComponent(parentPhone)}`;
                                try {
                                  await downloadAndOpenMaskedDocument({
                                    url,
                                    fileName: `Receipt_${rcpt.receipt_no || rcpt.id}.pdf`,
                                    title: `Fee Receipt • ${rcpt.receipt_no || ''}`,
                                  });
                                } catch (e) {
                                  Alert.alert('PDF Error', e?.message || 'Unable to open PDF viewer.');
                                }
                              }}
                            >
                              <Text style={styles.shareBtnText}>Download PDF</Text>
                            </TouchableOpacity>
                          )}
                        </View>
                      ))}
                    </View>
                  )}
                </View>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </AnimatedEntrance>
  );
}

const styles = StyleSheet.create({
  countdownCard: {
    borderRadius: 18,
    padding: 15,
    marginBottom: 14,
    borderWidth: 1.5,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  countdownCardWarn: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FCD34D',
  },
  countdownCardUrgent: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FCA5A5',
  },
  eyebrow: { fontSize: 10, fontWeight: '900', letterSpacing: 0.6 },
  countdownTitle: { fontSize: 15, fontWeight: '800', color: '#0F172A', marginTop: 2 },
  countdownSub: { fontSize: 12, color: '#475569', marginTop: 2 },
  pillBtn: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  pillBtnText: { fontSize: 12, fontWeight: '800' },
  compactCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 13,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    flexDirection: 'row',
    alignItems: 'center',
  },
  compactTitle: { fontSize: 13, fontWeight: '800', color: '#1E293B' },
  compactSub: { fontSize: 11, color: '#64748B', marginTop: 1 },
  compactAction: { fontSize: 12, fontWeight: '800', color: '#4F46E5' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15,23,42,0.6)',
    justifyContent: 'center',
    padding: 16,
  },
  modalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    padding: 18,
    maxHeight: '88%',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderColor: '#E2E8F0',
    paddingBottom: 10,
    marginBottom: 12,
  },
  modalTitle: { fontSize: 16, fontWeight: '800', color: '#0F172A' },
  modalSub: { fontSize: 12, color: '#64748B', marginTop: 2 },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtnText: { fontSize: 15, fontWeight: '800', color: '#475569' },
  planBox: {
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 16,
    padding: 12,
    marginBottom: 12,
    backgroundColor: '#F8FAFC',
  },
  planRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  planCourse: { fontSize: 14, fontWeight: '800', color: '#0F172A', flex: 1, marginRight: 8 },
  statusBadge: { borderRadius: 10, paddingHorizontal: 8, paddingVertical: 3 },
  planMeta: { fontSize: 11, color: '#64748B', marginTop: 4, marginBottom: 8 },
  instRow: {
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    padding: 9,
    marginBottom: 5,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    flexDirection: 'row',
    alignItems: 'center',
  },
  instTitle: { fontSize: 12, fontWeight: '700', color: '#1E293B' },
  instDue: { fontSize: 10, color: '#64748B', marginTop: 1 },
  instAmt: { fontSize: 13, fontWeight: '800', color: '#0F172A' },
  receiptsBlock: { marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderColor: '#E2E8F0' },
  receiptsHeading: { fontSize: 10, fontWeight: '800', color: '#64748B', marginBottom: 6 },
  receiptRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EEF2FF',
    borderRadius: 10,
    padding: 8,
    marginBottom: 5,
    gap: 6,
  },
  receiptNo: { fontSize: 11, fontWeight: '800', color: '#3730A3' },
  receiptMeta: { fontSize: 10, color: '#4338CA' },
  receiptAmt: { fontSize: 12, fontWeight: '900', color: '#1E1B4B' },
  shareBtn: {
    backgroundColor: '#4F46E5',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  shareBtnText: { color: '#FFFFFF', fontSize: 10, fontWeight: '800' },
});
