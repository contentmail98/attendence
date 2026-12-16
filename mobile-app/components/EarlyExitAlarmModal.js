import React, { useEffect, useState } from 'react';
import {
  Animated,
  Linking,
  Modal,
  Platform,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  Vibration,
  View,
} from 'react-native';
import { CloseIcon, DepartureShieldIcon } from './CustomIcons';

const ALARM_DURATION_SECONDS = 300; // 5 minutes

function formatCountdown(totalSec) {
  const safe = Math.max(0, totalSec);
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Full-Screen 5-Minute Non-Stop Vibrating Alarm Modal.
 * Triggered ONLY on the Early Exit student's Parent mobile device.
 */
export default function EarlyExitAlarmModal({
  alarmEvent,
  onAcknowledge,
}) {
  const [secondsLeft, setSecondsLeft] = useState(ALARM_DURATION_SECONDS);
  const [pulseAnim] = useState(() => new Animated.Value(1));

  useEffect(() => {
    if (!alarmEvent) {
      Vibration.cancel();
      return;
    }

    setSecondsLeft(ALARM_DURATION_SECONDS);

    // Continuous 5-minute vibration
    let iosInterval = null;
    try {
      if (Platform.OS === 'android') {
        Vibration.vibrate([0, 900, 350, 900, 350], true);
      } else {
        Vibration.vibrate([0, 700, 300]);
        iosInterval = setInterval(() => {
          Vibration.vibrate([0, 700, 300]);
        }, 1200);
      }
    } catch (e) {}

    // Visual pulsing animation like a Google Calendar / Alarm screen
    const pulseLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 1.12,
          duration: 550,
          useNativeDriver: true,
        }),
        Animated.timing(pulseAnim, {
          toValue: 1,
          duration: 550,
          useNativeDriver: true,
        }),
      ])
    );
    pulseLoop.start();

    const countdownInterval = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          clearInterval(countdownInterval);
          Vibration.cancel();
          if (iosInterval) clearInterval(iosInterval);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    const stopVibrationTimer = setTimeout(() => {
      Vibration.cancel();
      if (iosInterval) clearInterval(iosInterval);
    }, ALARM_DURATION_SECONDS * 1000);

    return () => {
      clearInterval(countdownInterval);
      clearTimeout(stopVibrationTimer);
      if (iosInterval) clearInterval(iosInterval);
      pulseLoop.stop();
      Vibration.cancel();
    };
  }, [alarmEvent, pulseAnim]);

  if (!alarmEvent) {
    return null;
  }

  const handleStopAndAcknowledge = () => {
    Vibration.cancel();
    onAcknowledge && onAcknowledge(alarmEvent);
  };

  const handleCallInstitute = () => {
    Vibration.cancel();
    onAcknowledge && onAcknowledge(alarmEvent);
    const rawPhone = (alarmEvent.institutePhone || '').trim();
    if (rawPhone) {
      Linking.openURL(`tel:${rawPhone}`).catch(() => {});
    }
  };

  return (
    <Modal
      visible={!!alarmEvent}
      animationType="slide"
      presentationStyle="fullScreen"
      statusBarTranslucent={true}
      onRequestClose={handleStopAndAcknowledge}
    >
      <StatusBar barStyle="light-content" backgroundColor="#7F1D1D" translucent={false} />
      <View style={styles.fullScreenWrap}>
        {/* Google Calendar-style Top-Right Cross Button to Stop Alarm */}
        <TouchableOpacity
          style={styles.closeCrossBtn}
          onPress={handleStopAndAcknowledge}
          activeOpacity={0.8}
          accessibilityLabel="Close and stop alarm"
        >
          <CloseIcon size={20} color="#FFFFFF" />
        </TouchableOpacity>

        {/* Top Alarm Header & 5-Min Live Timer */}
        <View style={styles.topBand}>
          <View style={styles.alarmPill}>
            <Text style={styles.alarmPillText}>URGENT EARLY EXIT ALARM</Text>
          </View>
          <Text style={styles.timerText}>{formatCountdown(secondsLeft)}</Text>
          <Text style={styles.timerSub}>
            {secondsLeft > 0
              ? 'Continuous vibrating alert active (5 min max)'
              : '5-minute vibration finished — tap below to close'}
          </Text>
        </View>

        {/* Center Pulsing Alert Icon */}
        <Animated.View style={[styles.pulseCircle, { transform: [{ scale: pulseAnim }] }]}>
          <DepartureShieldIcon size={54} color="#FFFFFF" />
        </Animated.View>

        {/* High-Contrast Info Card */}
        <View style={styles.detailCard}>
          <Text style={styles.instituteLabel}>
            {(alarmEvent.instituteName || 'COACHING INSTITUTE').toUpperCase()}
          </Text>
          <Text style={styles.studentName} numberOfLines={2}>
            {alarmEvent.studentName || `Student #${alarmEvent.studentId || ''}`}
          </Text>
          <Text style={styles.metaLine}>
            ID #{alarmEvent.studentId || '--'} • Departed Early at{' '}
            {alarmEvent.departedAt || 'Just Now'}
          </Text>

          <View style={styles.reasonBox}>
            <Text style={styles.reasonLabel}>REASON FOR LEAVING</Text>
            <Text style={styles.reasonValue}>
              {alarmEvent.reason || 'Early departure recorded by institute'}
            </Text>
            {!!alarmEvent.notes && (
              <Text style={styles.notesValue}>Notes: {alarmEvent.notes}</Text>
            )}
          </View>

          <View style={styles.staticNoticeBox}>
            <Text style={styles.staticNoticeText}>
              For further information contact the institute.
            </Text>
          </View>
        </View>

        {/* Bottom Dismiss & Contact Controls */}
        <View style={styles.actionsWrap}>
          {!!alarmEvent.institutePhone && (
            <TouchableOpacity
              style={styles.callBtn}
              onPress={handleCallInstitute}
              activeOpacity={0.85}
            >
              <Text style={styles.callBtnText}>
                Call Institute ({alarmEvent.institutePhone})
              </Text>
            </TouchableOpacity>
          )}

          <TouchableOpacity
            style={styles.stopBtn}
            onPress={handleStopAndAcknowledge}
            activeOpacity={0.88}
          >
            <Text style={styles.stopBtnText}>ACKNOWLEDGE & STOP ALARM</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fullScreenWrap: {
    flex: 1,
    backgroundColor: '#7F1D1D',
    paddingHorizontal: 20,
    paddingTop: Platform.OS === 'ios' ? 56 : 42,
    paddingBottom: 28,
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  closeCrossBtn: {
    position: 'absolute',
    top: Platform.OS === 'ios' ? 52 : 36,
    right: 18,
    zIndex: 20,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    borderWidth: 1.5,
    borderColor: 'rgba(254, 202, 202, 0.7)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  topBand: {
    alignItems: 'center',
  },
  alarmPill: {
    backgroundColor: '#DC2626',
    borderWidth: 1.5,
    borderColor: '#FCA5A5',
    paddingHorizontal: 14,
    paddingVertical: 5,
    borderRadius: 999,
    marginBottom: 10,
  },
  alarmPillText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 1.1,
  },
  timerText: {
    fontSize: 44,
    fontWeight: '900',
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
    letterSpacing: 2,
  },
  timerSub: {
    fontSize: 11,
    color: '#FECACA',
    fontWeight: '700',
    marginTop: 2,
    textAlign: 'center',
  },
  pulseCircle: {
    width: 96,
    height: 96,
    borderRadius: 48,
    backgroundColor: '#B91C1C',
    borderWidth: 3,
    borderColor: '#FECACA',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.4,
    shadowRadius: 16,
    elevation: 10,
  },
  detailCard: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    padding: 20,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 16,
    elevation: 8,
  },
  instituteLabel: {
    fontSize: 11,
    fontWeight: '900',
    color: '#991B1B',
    letterSpacing: 0.8,
  },
  studentName: {
    fontSize: 22,
    fontWeight: '900',
    color: '#0F172A',
    marginTop: 4,
  },
  metaLine: {
    fontSize: 12,
    fontWeight: '700',
    color: '#64748B',
    marginTop: 4,
  },
  reasonBox: {
    marginTop: 14,
    backgroundColor: '#FEF2F2',
    borderLeftWidth: 4,
    borderLeftColor: '#DC2626',
    borderRadius: 12,
    padding: 12,
  },
  reasonLabel: {
    fontSize: 10,
    fontWeight: '900',
    color: '#B91C1C',
    letterSpacing: 0.6,
  },
  reasonValue: {
    fontSize: 16,
    fontWeight: '800',
    color: '#7F1D1D',
    marginTop: 3,
  },
  notesValue: {
    fontSize: 12,
    color: '#475569',
    marginTop: 4,
    fontWeight: '600',
  },
  staticNoticeBox: {
    marginTop: 12,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 12,
    padding: 12,
    alignItems: 'center',
  },
  staticNoticeText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#92400E',
    textAlign: 'center',
  },
  actionsWrap: {
    width: '100%',
    gap: 10,
  },
  callBtn: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    paddingVertical: 14,
    alignItems: 'center',
  },
  callBtnText: {
    color: '#7F1D1D',
    fontSize: 14,
    fontWeight: '900',
  },
  stopBtn: {
    width: '100%',
    backgroundColor: '#0F172A',
    borderWidth: 2,
    borderColor: '#FCA5A5',
    borderRadius: 16,
    paddingVertical: 16,
    alignItems: 'center',
  },
  stopBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '900',
    letterSpacing: 0.8,
  },
});
