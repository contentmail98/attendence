import React, { useEffect, useRef } from 'react';
import {
  Animated,
  Easing,
  Modal,
  PanResponder,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  AnimatedProgressBar,
  LivePulseBadge,
  useReducedMotion,
} from './AnimatedPrimitives';
import {
  CloseIcon,
  DepartureShieldIcon,
  PunchDirectionIcon,
  ScannerTargetIcon,
} from './CustomIcons';

export function resolveSheetDismissGesture(dy, vy) {
  return dy > 95 || vy > 0.65;
}

/**
 * Floating Biometric Punch Detail Sheet
 * Adapted from 21ar/open-ui Shots 1316930259 ("Plasma Transaction Detail Sheet Open Interaction"):
 * - Background remains anchored (full scale) while backdrop fades smoothly.
 * - Floating rounded detail sheet rises with spring physics (zero overshoot under reduced motion).
 * - Supports touch swipe-down dismissal with snap-back cancellation + Escape/Back key close.
 */
export default function PunchDetailBottomSheet({
  visible,
  punch,
  studentName,
  role = 'parent', // 'admin' | 'faculty' | 'parent'
  onClose,
  onTriggerEarlyExit,
}) {
  const reduced = useReducedMotion();
  const backdropOpacity = useRef(new Animated.Value(0)).current;
  const sheetY = useRef(new Animated.Value(420)).current;

  const dismissAnimated = () => {
    if (reduced) {
      onClose && onClose();
      return;
    }
    Animated.parallel([
      Animated.timing(backdropOpacity, {
        toValue: 0,
        duration: 160,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(sheetY, {
        toValue: 420,
        duration: 190,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start(() => {
      onClose && onClose();
    });
  };

  useEffect(() => {
    if (!visible) return;
    if (reduced) {
      backdropOpacity.setValue(1);
      sheetY.setValue(0);
      return;
    }
    backdropOpacity.setValue(0);
    sheetY.setValue(420);
    Animated.parallel([
      Animated.timing(backdropOpacity, {
        toValue: 1,
        duration: 180,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.spring(sheetY, {
        toValue: 0,
        tension: 68,
        friction: 11,
        useNativeDriver: true,
      }),
    ]).start();
  }, [visible, reduced, backdropOpacity, sheetY]);

  useEffect(() => {
    if (!visible || Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') dismissAnimated();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [visible, reduced]);

  const panResponder = useRef(null);
  panResponder.current = PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => g.dy > 8 && Math.abs(g.dy) > Math.abs(g.dx),
    onPanResponderMove: (_, g) => {
      if (g.dy > 0) sheetY.setValue(g.dy);
    },
    onPanResponderRelease: (_, g) => {
      if (resolveSheetDismissGesture(g.dy, g.vy)) {
        dismissAnimated();
      } else {
        Animated.spring(sheetY, {
          toValue: 0,
          tension: 110,
          friction: 14,
          useNativeDriver: true,
        }).start();
      }
    },
    onPanResponderTerminate: () => {
      Animated.spring(sheetY, {
        toValue: 0,
        tension: 110,
        friction: 14,
        useNativeDriver: true,
      }).start();
    },
  });

  if (!visible || !punch) return null;

  const isEntry = punch.punch_type === 'ENTRY';
  const isEarly = !!punch.is_early_exit;
  const accent = isEarly ? '#D97706' : isEntry ? '#059669' : '#DC2626';
  const pillBg = isEarly ? '#FEF3C7' : isEntry ? '#DCFCE7' : '#FEE2E2';
  const statusLabel = isEarly ? 'EARLY EXIT LOGGED' : isEntry ? 'VERIFIED GATE ENTRY' : 'CHECKED OUT';

  let dateStr = 'Today';
  let timeStr = '--:--';
  if (punch.punch_time) {
    const dt = new Date(punch.punch_time);
    if (!isNaN(dt.getTime())) {
      dateStr = dt.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
      timeStr = dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    }
  }

  const displayName = punch.student_name || studentName || `Student #${punch.student_id || '--'}`;
  const arrivalPct = isEarly ? 68 : isEntry ? 100 : 100;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="none"
      onRequestClose={dismissAnimated}
    >
      <View style={styles.root}>
        <Animated.View style={[styles.backdrop, { opacity: backdropOpacity }]}>
          <TouchableOpacity
            style={StyleSheet.absoluteFillObject}
            activeOpacity={1}
            accessibilityLabel="Close biometric event details"
            onPress={dismissAnimated}
          />
        </Animated.View>

        <Animated.View
          style={[styles.sheet, { transform: [{ translateY: sheetY }] }]}
          {...panResponder.current.panHandlers}
        >
          <View style={styles.grabHandle} />

          <View style={styles.header}>
            <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
              <View style={[styles.crestBox, { backgroundColor: pillBg }]}>
                {isEarly ? (
                  <DepartureShieldIcon size={22} color={accent} />
                ) : (
                  <PunchDirectionIcon isEntry={isEntry} size={22} />
                )}
              </View>
              <View style={{ marginLeft: 12, flex: 1 }}>
                <Text style={styles.title} numberOfLines={1}>
                  {displayName}
                </Text>
                <Text style={styles.subtitle}>
                  {dateStr} • {timeStr}
                </Text>
              </View>
            </View>
            <TouchableOpacity
              onPress={dismissAnimated}
              accessibilityLabel="Close detail sheet"
              style={styles.closeBtn}
            >
              <CloseIcon size={16} color="#475569" />
            </TouchableOpacity>
          </View>

          <View style={[styles.statusStrip, { backgroundColor: pillBg }]}>
            <LivePulseBadge color={accent} size={7} />
            <Text style={[styles.statusStripTxt, { color: accent }]}>{statusLabel}</Text>
          </View>

          <View style={styles.progressBox}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 }}>
              <Text style={styles.progressLbl}>Gate Scan → Classroom FIFO Sync</Text>
              <Text style={[styles.progressPct, { color: accent }]}>{arrivalPct}%</Text>
            </View>
            <AnimatedProgressBar
              percent={arrivalPct}
              color={accent}
              trackColor="#E2E8F0"
              height={7}
            />
          </View>

          <View style={styles.metaTable}>
            <View style={styles.metaRow}>
              <Text style={styles.metaKey}>Status</Text>
              <Text style={[styles.metaVal, { color: accent }]}>
                {isEarly ? 'Early Exit' : isEntry ? 'Present Inside' : 'Departed'}
              </Text>
            </View>
            <View style={styles.metaDivider} />
            <View style={styles.metaRow}>
              <Text style={styles.metaKey}>Biometric ID</Text>
              <Text style={styles.metaVal}>#{punch.student_id || '--'}</Text>
            </View>
            <View style={styles.metaDivider} />
            <View style={styles.metaRow}>
              <Text style={styles.metaKey}>Terminal</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                <ScannerTargetIcon size={13} color="#64748B" />
                <Text style={styles.metaVal}>{punch.device_name || 'Biometric Gate'}</Text>
              </View>
            </View>
            {!!punch.reason && (
              <>
                <View style={styles.metaDivider} />
                <View style={styles.metaRow}>
                  <Text style={styles.metaKey}>Remarks</Text>
                  <Text style={[styles.metaVal, { color: '#D97706' }]} numberOfLines={2}>
                    {punch.reason}
                  </Text>
                </View>
              </>
            )}
          </View>

          <View style={styles.footerActions}>
            {(role === 'admin' || role === 'faculty') && isEntry && !isEarly && onTriggerEarlyExit && (
              <TouchableOpacity
                style={styles.secondaryActionBtn}
                onPress={() => {
                  dismissAnimated();
                  onTriggerEarlyExit(punch);
                }}
                activeOpacity={0.85}
              >
                <Text style={styles.secondaryActionTxt}>Log Early Exit</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity
              style={styles.primaryDoneBtn}
              onPress={dismissAnimated}
              activeOpacity={0.85}
            >
              <Text style={styles.primaryDoneTxt}>Done</Text>
            </TouchableOpacity>
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(15, 23, 42, 0.48)',
  },
  sheet: {
    backgroundColor: '#FFFFFF',
    marginHorizontal: 10,
    marginBottom: Platform.OS === 'ios' ? 20 : 12,
    borderRadius: 26,
    padding: 18,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.14,
    shadowRadius: 18,
    elevation: 14,
  },
  grabHandle: {
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#CBD5E1',
    alignSelf: 'center',
    marginBottom: 14,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  crestBox: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0F172A',
  },
  subtitle: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
    fontWeight: '600',
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 12,
  },
  statusStripTxt: {
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 0.5,
  },
  progressBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 12,
  },
  progressLbl: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
  },
  progressPct: {
    fontSize: 11,
    fontWeight: '900',
  },
  metaTable: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
    overflow: 'hidden',
    marginBottom: 14,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 10,
  },
  metaDivider: {
    height: 1,
    backgroundColor: '#F1F5F9',
  },
  metaKey: {
    fontSize: 12,
    fontWeight: '600',
    color: '#64748B',
  },
  metaVal: {
    fontSize: 12,
    fontWeight: '800',
    color: '#0F172A',
    flexShrink: 1,
    textAlign: 'right',
  },
  footerActions: {
    flexDirection: 'row',
    gap: 8,
  },
  secondaryActionBtn: {
    flex: 1,
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FCD34D',
    borderRadius: 14,
    paddingVertical: 12,
    alignItems: 'center',
  },
  secondaryActionTxt: {
    color: '#92400E',
    fontSize: 13,
    fontWeight: '800',
  },
  primaryDoneBtn: {
    flex: 1,
    backgroundColor: '#0F172A',
    borderRadius: 14,
    paddingVertical: 12,
    alignItems: 'center',
  },
  primaryDoneTxt: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
});
