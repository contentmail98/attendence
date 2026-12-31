import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Animated,
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  FlatList,
  ActivityIndicator,
  Alert,
  SafeAreaView,
  StatusBar,
  Platform,
  RefreshControl,
  ScrollView,
  Linking,
  Vibration,
  Modal,
  KeyboardAvoidingView,
  Keyboard,
  BackHandler,
  AppState,
  Image,
} from 'react-native';
import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import * as Updates from 'expo-updates';
import Constants from 'expo-constants';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  AcademyEmblem,
  ChimeIcon,
  ExitDoorIcon,
  SyncCycleIcon,
  PunchDirectionIcon,
  ScannerTargetIcon,
  CalendarBadgeIcon,
  StatusCrest,
  EmptyAttendanceGraphic,
  BackArrowIcon,
  HomeTabIcon,
  MenuIcon,
  ChevronDownIcon,
  CloseIcon,
  CheckIcon,
  DepartureShieldIcon,
  MegaphoneNoticeIcon,
  ScheduleCalendarIcon,
  GradeClipboardIcon,
  AttendancePunchesIcon,
  AnalyticsTrendIcon,
  ChevronBackIcon,
  SearchMagnifierIcon,
  UsersDirectoryIcon,
  FacultyTieIcon,
  LivePulseIcon,
  EditPencilIcon,
  TrashDeleteIcon,
  BillingReceiptIcon,
  PayslipWalletIcon,
  ExpenseChartIcon,
  ShieldLockIcon,
} from './components/CustomIcons';
import ParentBillingCard from './components/ParentBillingCard';
import EarlyExitAlarmModal from './components/EarlyExitAlarmModal';
import ClassManagementScreen from './components/ClassManagementScreen';
import InstituteBrandingModal from './components/InstituteBrandingModal';
import TextInput from './components/StyledTextInput';
import {
  TeacherBillingScreen,
  TeacherPayrollScreen,
  TeacherExpensesScreen,
  TeacherEnquiriesScreen,
  TeacherLeavesScreen,
} from './components/TeacherFinanceScreens';
import {
  AnimatedEntrance,
  AnimatedTabStage,
  AnimatedPressableCard,
  LivePulseBadge,
  AnimatedCounter,
  AnimatedProgressBar,
  SwipeablePager,
  MorphingBottomBar,
  AnimatedSegmentedPill,
  BiometricRadarBeacon,
  LiveGateTelemetryStrip,
  SkeletonCardList,
  useReducedMotion,
} from './components/AnimatedPrimitives';
import PunchDetailBottomSheet from './components/PunchDetailBottomSheet';
import {
  downloadAndOpenMaskedDocument,
  MaskedDocumentPreviewModal,
} from './components/maskedDownloader';

// Tracks active auth session role so foreground handler blocks student alerts during Teacher login
let _authSnapshot = { isLoggedIn: false, activeRole: 'parent' };

Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    const data = notification?.request?.content?.data || {};
    const allowAlert =
      Boolean(data.isLocalSystemTest) ||
      (_authSnapshot.isLoggedIn && _authSnapshot.activeRole === 'parent') ||
      (_authSnapshot.isLoggedIn && _authSnapshot.activeRole === 'teacher' && (data.type === 'FACULTY_ATTENDANCE' || data.type === 'payroll_admin_otp'));

    if (!allowAlert) {
      return {
        shouldShowAlert: false,
        shouldShowBanner: false,
        shouldShowList: false,
        shouldPlaySound: false,
        shouldSetBadge: false,
        priority: Notifications.AndroidNotificationPriority.MIN,
      };
    }

    return {
      shouldShowAlert: true,
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: true,
      priority: Notifications.AndroidNotificationPriority.MAX,
    };
  },
});

// Production Render Server URL
const SERVER_URL = 'https://attendance-api-iw7z.onrender.com';

function fetchWithTimeout(url, options = {}, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`Request timed out after ${timeoutMs / 1000}s. Server is not reachable.`));
    }, timeoutMs);

    fetch(url, { ...options, signal: controller.signal })
      .then((res) => {
        clearTimeout(timer);
        resolve(res);
      })
      .catch((err) => {
        clearTimeout(timer);
        if (err.name === 'AbortError') {
          reject(new Error(`Request timed out after ${timeoutMs / 1000}s. Server not reachable.`));
        } else {
          reject(err);
        }
      });
  });
}

const DAYS_OF_WEEK = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/**
 * Debounce rapid text inputs to avoid expensive filtering on every keystroke.
 */
function useDebouncedValue(value, delayMs = 220) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    if (!value) {
      setDebounced(value);
      return;
    }
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

/**
 * 1. Reusable Dropdown Picker Component
 */
function DropdownPicker({
  label,
  value,
  options = [],
  onSelect,
  placeholder = 'Select an option...',
  searchable = false,
  containerStyle,
  triggerStyle,
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const debouncedDropdownQuery = useDebouncedValue(searchQuery, 200);

  // Normalize options to [{ value, label, subLabel, icon, badge }]
  const normalizedOptions = options.map((opt) => {
    if (typeof opt === 'string' || typeof opt === 'number') {
      return { value: opt, label: String(opt), subLabel: '', icon: null, badge: null };
    }
    return {
      value: opt.value !== undefined ? opt.value : opt.key || opt.id,
      label: opt.label || opt.name || String(opt.value),
      subLabel: opt.subLabel || opt.description || '',
      icon: opt.icon || null,
      badge: opt.badge || null,
    };
  });

  const selectedOpt = normalizedOptions.find((o) => String(o.value) === String(value));

  const filteredOptions = normalizedOptions.filter((o) => {
    if (!debouncedDropdownQuery.trim()) return true;
    const q = debouncedDropdownQuery.toLowerCase();
    return (
      o.label.toLowerCase().includes(q) ||
      (o.subLabel && o.subLabel.toLowerCase().includes(q))
    );
  });

  const handleSelect = (val) => {
    onSelect(val);
    setIsOpen(false);
    setSearchQuery('');
  };

  return (
    <View style={[{ marginBottom: 14 }, containerStyle]}>
      {label && <Text style={styles.dropdownLabel}>{label}</Text>}
      <TouchableOpacity
        style={[styles.dropdownTrigger, triggerStyle, isOpen && styles.dropdownTriggerActive]}
        onPress={() => setIsOpen(true)}
        activeOpacity={0.8}
      >
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center' }}>
          {selectedOpt?.icon && <Text style={{ fontSize: 16, marginRight: 8 }}>{selectedOpt.icon}</Text>}
          <View style={{ flex: 1 }}>
            <Text
              style={[
                styles.dropdownTriggerText,
                !selectedOpt && styles.dropdownPlaceholderText,
              ]}
              numberOfLines={1}
            >
              {selectedOpt ? selectedOpt.label : placeholder}
            </Text>
            {selectedOpt?.subLabel ? (
              <Text style={styles.dropdownTriggerSubText} numberOfLines={1}>
                {selectedOpt.subLabel}
              </Text>
            ) : null}
          </View>
        </View>
        <View style={styles.dropdownChevronBox}>
          <ChevronDownIcon size={14} color="#6366F1" />
        </View>
      </TouchableOpacity>

      {/* Modal Dropdown Menu */}
      <Modal
        visible={isOpen}
        transparent={true}
        animationType="fade"
        onRequestClose={() => {
          setIsOpen(false);
          setSearchQuery('');
        }}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={{ flex: 1 }}
        >
          <TouchableOpacity
            style={styles.dropdownModalBackdrop}
            activeOpacity={1}
            onPress={() => {
              setIsOpen(false);
              setSearchQuery('');
            }}
          >
            <View
              style={styles.dropdownModalContent}
              onStartShouldSetResponder={() => true}
            >
            {/* Modal Header */}
            <View style={styles.dropdownModalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.dropdownModalTitle}>{label || 'Select Option'}</Text>
                <Text style={styles.dropdownModalSub}>Tap an item below to select</Text>
              </View>
              <TouchableOpacity
                style={styles.dropdownModalCloseBtn}
                onPress={() => {
                  setIsOpen(false);
                  setSearchQuery('');
                }}
              >
                <CloseIcon size={16} color="#64748B" />
              </TouchableOpacity>
            </View>

            {/* Search Input (if searchable or > 6 items) */}
            {(searchable || normalizedOptions.length > 6) && (
              <View style={styles.dropdownSearchBox}>
                <View style={{ marginRight: 8 }}>
                  <SearchMagnifierIcon size={14} color="#64748B" />
                </View>
                <TextInput
                  style={styles.dropdownSearchInput}
                  placeholder="Type to filter..."
                  placeholderTextColor="#94A3B8"
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                  autoCorrect={false}
                />
                {searchQuery ? (
                  <TouchableOpacity onPress={() => setSearchQuery('')}>
                    <CloseIcon size={14} color="#94A3B8" />
                  </TouchableOpacity>
                ) : null}
              </View>
            )}

            {/* Options List */}
            <ScrollView style={{ maxHeight: 340 }} keyboardShouldPersistTaps="handled">
              {filteredOptions.length === 0 ? (
                <View style={styles.dropdownEmptyBox}>
                  <Text style={{ fontSize: 14, color: '#94A3B8', textAlign: 'center' }}>
                    No matching options found
                  </Text>
                </View>
              ) : (
                filteredOptions.map((opt) => {
                  const isSelected = String(opt.value) === String(value);
                  return (
                    <TouchableOpacity
                      key={String(opt.value)}
                      style={[
                        styles.dropdownOptionItem,
                        isSelected && styles.dropdownOptionItemSelected,
                      ]}
                      onPress={() => handleSelect(opt.value)}
                      activeOpacity={0.7}
                    >
                      {opt.icon ? (
                        <Text style={{ fontSize: 18, marginRight: 10 }}>{opt.icon}</Text>
                      ) : null}
                      <View style={{ flex: 1 }}>
                        <Text
                          style={[
                            styles.dropdownOptionText,
                            isSelected && styles.dropdownOptionTextSelected,
                          ]}
                        >
                          {opt.label}
                        </Text>
                        {opt.subLabel ? (
                          <Text
                            style={[
                              styles.dropdownOptionSubText,
                              isSelected && styles.dropdownOptionSubTextSelected,
                            ]}
                          >
                            {opt.subLabel}
                          </Text>
                        ) : null}
                      </View>
                      {opt.badge ? (
                        <View style={styles.dropdownBadge}>
                          <Text style={styles.dropdownBadgeText}>{opt.badge}</Text>
                        </View>
                      ) : null}
                      {isSelected ? (
                        <View style={styles.dropdownCheckCircle}>
                          <CheckIcon size={12} color="#FFFFFF" />
                        </View>
                      ) : (
                        <View style={styles.dropdownRadioEmpty} />
                      )}
                    </TouchableOpacity>
                  );
                })
              )}
            </ScrollView>
          </View>
        </TouchableOpacity>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

/**
 * Renders the logged-in institute's uploaded logo inside a rounded badge,
 * falling back to the user's initial when no logo is uploaded or on load error.
 */
function InstituteAvatarBadge({ logoUri, fallbackText = 'A', containerStyle, textStyle }) {
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    setLoadFailed(false);
  }, [logoUri]);

  if (logoUri && !loadFailed) {
    return (
      <View style={[containerStyle, { backgroundColor: '#FFFFFF', padding: 3, overflow: 'hidden' }]}>
        <Image
          source={{ uri: logoUri }}
          style={{ width: '100%', height: '100%', borderRadius: 999 }}
          resizeMode="contain"
          onError={() => setLoadFailed(true)}
        />
      </View>
    );
  }

  return (
    <View style={containerStyle}>
      <Text style={textStyle}>{fallbackText}</Text>
    </View>
  );
}

/**
 * 2. Reusable Left Sidebar Drawer Component
 */
function SidebarDrawer({
  isOpen,
  onClose,
  role = 'parent',
  userProfile = {},
  activeTab,
  onNavigate,
  onLogout,
  onTestSound,
  onRefresh,
  onOpenBranding,
  counts = {},
  permissions = {},
  studentsList = [],
  selectedStudentId,
  onSelectStudent,
}) {
  const reduced = useReducedMotion();
  const drawerSlideX = useRef(new Animated.Value(-320)).current;

  useEffect(() => {
    if (!isOpen) return;
    if (reduced) {
      drawerSlideX.setValue(0);
      return;
    }
    drawerSlideX.setValue(-320);
    Animated.spring(drawerSlideX, {
      toValue: 0,
      tension: 82,
      friction: 13,
      useNativeDriver: true,
    }).start();
  }, [isOpen, reduced, drawerSlideX]);

  if (!isOpen) return null;

  const isParent = role === 'parent';

  return (
    <Modal visible={isOpen} transparent={true} animationType="fade" onRequestClose={onClose}>
      <View style={styles.drawerOverlay}>
        {/* Backdrop (tap to close) */}
        <TouchableOpacity
          style={styles.drawerBackdrop}
          activeOpacity={1}
          onPress={onClose}
        />

        {/* Drawer Content Panel (Slides from left) */}
        <Animated.View style={[styles.drawerContainer, { transform: [{ translateX: drawerSlideX }] }]}>
          {/* Drawer Header */}
          <View style={styles.drawerHeader}>
            <View style={styles.drawerHeaderTop}>
              <View style={styles.drawerRoleBadge}>
                <Text style={styles.drawerRoleBadgeText}>
                  {isParent ? 'PARENT PORTAL' : userProfile.isAdmin ? 'ADMIN PORTAL' : 'FACULTY PORTAL'}
                </Text>
              </View>
              <TouchableOpacity style={styles.drawerCloseBtn} onPress={onClose} activeOpacity={0.7}>
                <CloseIcon size={18} color="#FFFFFF" />
              </TouchableOpacity>
            </View>

            <View style={styles.drawerProfileRow}>
              <InstituteAvatarBadge
                logoUri={userProfile.logoUrl}
                fallbackText={userProfile.name ? userProfile.name.charAt(0).toUpperCase() : (isParent ? 'S' : 'T')}
                containerStyle={styles.drawerAvatar}
                textStyle={styles.drawerAvatarText}
              />
              <View style={{ flex: 1 }}>
                <Text style={styles.drawerProfileName} numberOfLines={1}>
                  {userProfile.name || (isParent ? 'Student' : 'Faculty Member')}
                </Text>
                <Text style={styles.drawerProfileSub} numberOfLines={1}>
                  {userProfile.instituteName || 'Institute'}
                  {userProfile.id ? ` • ID: #${userProfile.id}` : ''}
                  {userProfile.subject ? ` • ${userProfile.subject}` : ''}
                </Text>
                {userProfile.phone ? (
                  <Text style={styles.drawerProfilePhone}>{userProfile.phone}</Text>
                ) : null}
              </View>
            </View>
          </View>

          {/* Drawer Navigation Items */}
          <ScrollView
            style={styles.drawerBody}
            contentContainerStyle={{ paddingBottom: 18 }}
            showsVerticalScrollIndicator={false}
          >
            {/* Multi-student selector in drawer for parents */}
            {isParent && studentsList.length > 1 && (
              <View style={styles.drawerStudentSelector}>
                <Text style={styles.drawerSectionLabel}>SWITCH ACTIVE STUDENT</Text>
                {studentsList.map((st) => {
                  const isCur = String(st.student_id) === String(selectedStudentId);
                  return (
                    <TouchableOpacity
                      key={st.student_id}
                      style={[styles.drawerStudentItem, isCur && styles.drawerStudentItemActive]}
                      onPress={() => {
                        onSelectStudent && onSelectStudent(st);
                        onClose();
                      }}
                    >
                      <Text style={[styles.drawerStudentItemText, isCur && styles.drawerStudentItemTextActive]}>
                        #{st.student_id} {st.name}
                      </Text>
                      {isCur && <CheckIcon size={14} color="#4F46E5" />}
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}

            <Text style={styles.drawerSectionLabel}>NAVIGATION MENU</Text>

            {isParent ? (
              // PARENT NAVIGATION
              <>
                <TouchableOpacity
                  style={[styles.drawerNavItem, activeTab === 'home' && styles.drawerNavItemActive]}
                  onPress={() => { onNavigate('home'); onClose(); }}
                >
                  <View style={[styles.drawerNavIconBox, { backgroundColor: '#EEF2FF' }]}>
                    <HomeTabIcon size={18} color="#4F46E5" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.drawerNavText, activeTab === 'home' && styles.drawerNavTextActive]}>
                      Dashboard Home
                    </Text>
                    <Text style={styles.drawerNavSubText}>Overview & biometric status</Text>
                  </View>
                  <Text style={styles.drawerNavArrow}>›</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.drawerNavItem, activeTab === 'attendance' && styles.drawerNavItemActive]}
                  onPress={() => { onNavigate('attendance'); onClose(); }}
                >
                  <View style={[styles.drawerNavIconBox, { backgroundColor: '#EDE9FE' }]}>
                    <AttendancePunchesIcon size={18} color="#059669" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.drawerNavText, activeTab === 'attendance' && styles.drawerNavTextActive]}>
                      Attendance Logs
                    </Text>
                    <Text style={styles.drawerNavSubText}>Live punches & history</Text>
                  </View>
                  <Text style={styles.drawerNavArrow}>›</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.drawerNavItem, activeTab === 'announcements' && styles.drawerNavItemActive]}
                  onPress={() => { onNavigate('announcements'); onClose(); }}
                >
                  <View style={[styles.drawerNavIconBox, { backgroundColor: '#FEF3C7' }]}>
                    <MegaphoneNoticeIcon size={18} color="#D97706" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.drawerNavText, activeTab === 'announcements' && styles.drawerNavTextActive]}>
                      Notices & Holidays
                    </Text>
                    <Text style={styles.drawerNavSubText}>Broadcast updates & circulars</Text>
                  </View>
                  {counts.announcements !== undefined && (
                    <View style={styles.drawerBadgeAmber}>
                      <Text style={styles.drawerBadgeAmberText}>{counts.announcements}</Text>
                    </View>
                  )}
                  <Text style={styles.drawerNavArrow}>›</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.drawerNavItem, activeTab === 'timetable' && styles.drawerNavItemActive]}
                  onPress={() => { onNavigate('timetable'); onClose(); }}
                >
                  <View style={[styles.drawerNavIconBox, { backgroundColor: '#E0F2FE' }]}>
                    <ScheduleCalendarIcon size={18} color="#0284C7" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.drawerNavText, activeTab === 'timetable' && styles.drawerNavTextActive]}>
                      Class Timetable
                    </Text>
                    <Text style={styles.drawerNavSubText}>Weekly routine Mon–Sun</Text>
                  </View>
                  <Text style={styles.drawerNavArrow}>›</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.drawerNavItem, activeTab === 'tests' && styles.drawerNavItemActive]}
                  onPress={() => { onNavigate('tests'); onClose(); }}
                >
                  <View style={[styles.drawerNavIconBox, { backgroundColor: '#DCFCE7' }]}>
                    <AnalyticsTrendIcon size={18} color="#4F46E5" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.drawerNavText, activeTab === 'tests' && styles.drawerNavTextActive]}>
                      Tests & Growth
                    </Text>
                    <Text style={styles.drawerNavSubText}>Cumulative progress tracking</Text>
                  </View>
                  <Text style={styles.drawerNavArrow}>›</Text>
                </TouchableOpacity>
              </>
            ) : (
              // TEACHER NAVIGATION WITH LIVE COUNT BADGES
              <>
                <TouchableOpacity
                  style={[styles.drawerNavItem, activeTab === 'home' && styles.drawerNavItemActive]}
                  onPress={() => { onNavigate('home'); onClose(); }}
                >
                  <View style={[styles.drawerNavIconBox, { backgroundColor: '#EEF2FF' }]}>
                    <HomeTabIcon size={18} color="#4F46E5" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.drawerNavText, activeTab === 'home' && styles.drawerNavTextActive]}>
                      Faculty Dashboard
                    </Text>
                    <Text style={styles.drawerNavSubText}>Overview & quick stats</Text>
                  </View>
                  <Text style={styles.drawerNavArrow}>›</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.drawerNavItem, activeTab === 'live_feed' && styles.drawerNavItemActive]}
                  onPress={() => { onNavigate('live_feed'); onClose(); }}
                >
                  <View style={[styles.drawerNavIconBox, { backgroundColor: '#DCFCE7' }]}>
                    <LivePulseIcon size={18} color="#059669" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.drawerNavText, activeTab === 'live_feed' && styles.drawerNavTextActive]}>
                      Live Biometric Feed
                    </Text>
                    <Text style={styles.drawerNavSubText}>Real-time biometric punch feed</Text>
                  </View>
                  <View style={styles.drawerBadgeGreen}>
                    <Text style={styles.drawerBadgeGreenText}>{counts.punches || 0}</Text>
                  </View>
                  <Text style={styles.drawerNavArrow}>›</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.drawerNavItem, (activeTab === 'students_mgmt' || activeTab === 'classes_mgmt') && styles.drawerNavItemActive]}
                  onPress={() => { onNavigate('students_mgmt'); onClose(); }}
                >
                  <View style={[styles.drawerNavIconBox, { backgroundColor: '#EEF2FF' }]}>
                    <UsersDirectoryIcon size={18} color="#4F46E5" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.drawerNavText, (activeTab === 'students_mgmt' || activeTab === 'classes_mgmt') && styles.drawerNavTextActive]}>
                      Students & Batches
                    </Text>
                    <Text style={styles.drawerNavSubText}>Students, classes, batches & growth</Text>
                  </View>
                  <View style={styles.drawerBadgeBlue}>
                    <Text style={styles.drawerBadgeBlueText}>{counts.students || 0}</Text>
                  </View>
                  <Text style={styles.drawerNavArrow}>›</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.drawerNavItem, (activeTab === 'teachers_mgmt' || activeTab === 'payroll_mgmt') && styles.drawerNavItemActive]}
                  onPress={() => { onNavigate('teachers_mgmt'); onClose(); }}
                >
                  <View style={[styles.drawerNavIconBox, { backgroundColor: '#F3E8FF' }]}>
                    <FacultyTieIcon size={18} color="#7C3AED" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.drawerNavText, (activeTab === 'teachers_mgmt' || activeTab === 'payroll_mgmt') && styles.drawerNavTextActive]}>
                      Faculty & Payslips
                    </Text>
                    <Text style={styles.drawerNavSubText}>Teachers, salary setup & payslips</Text>
                  </View>
                  <View style={styles.drawerBadgePurple}>
                    <Text style={styles.drawerBadgePurpleText}>{counts.teachers || 0}</Text>
                  </View>
                  <Text style={styles.drawerNavArrow}>›</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.drawerNavItem]}
                  onPress={() => {
                    onNavigate('leaves_mgmt');
                    onClose();
                  }}
                >
                  <View style={[styles.drawerNavIconBox, { backgroundColor: '#FEF3C7' }]}>
                    <CalendarBadgeIcon size={18} color="#D97706" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.drawerNavText}>Leave Tracker</Text>
                    <Text style={styles.drawerNavSubText}>Apply, approve & yearly leave record</Text>
                  </View>
                  <Text style={styles.drawerNavArrow}>›</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.drawerNavItem, activeTab === 'early_out' && styles.drawerNavItemActive]}
                  onPress={() => { onNavigate('early_out'); onClose(); }}
                >
                  <View style={[styles.drawerNavIconBox, { backgroundColor: '#FEE2E2' }]}>
                    <DepartureShieldIcon size={18} color="#DC2626" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.drawerNavText, activeTab === 'early_out' && styles.drawerNavTextActive]}>
                      Early Exit Log
                    </Text>
                    <Text style={styles.drawerNavSubText}>Record exit & alert parent</Text>
                  </View>
                  <View style={styles.drawerBadgeRed}>
                    <Text style={styles.drawerBadgeRedText}>Alert</Text>
                  </View>
                  <Text style={styles.drawerNavArrow}>›</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.drawerNavItem, activeTab === 'notices' && styles.drawerNavItemActive]}
                  onPress={() => { onNavigate('notices'); onClose(); }}
                >
                  <View style={[styles.drawerNavIconBox, { backgroundColor: '#FEF3C7' }]}>
                    <MegaphoneNoticeIcon size={18} color="#D97706" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.drawerNavText, activeTab === 'notices' && styles.drawerNavTextActive]}>
                      Broadcast Notice
                    </Text>
                    <Text style={styles.drawerNavSubText}>Declare holiday or change</Text>
                  </View>
                  <View style={styles.drawerBadgeAmber}>
                    <Text style={styles.drawerBadgeAmberText}>{counts.announcements || 0}</Text>
                  </View>
                  <Text style={styles.drawerNavArrow}>›</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.drawerNavItem, activeTab === 'timetable_mgmt' && styles.drawerNavItemActive]}
                  onPress={() => { onNavigate('timetable_mgmt'); onClose(); }}
                >
                  <View style={[styles.drawerNavIconBox, { backgroundColor: '#E0F2FE' }]}>
                    <ScheduleCalendarIcon size={18} color="#0284C7" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.drawerNavText, activeTab === 'timetable_mgmt' && styles.drawerNavTextActive]}>
                      Timetable Manager
                    </Text>
                    <Text style={styles.drawerNavSubText}>Configure weekly routine</Text>
                  </View>
                  <View style={styles.drawerBadgeBlue}>
                    <Text style={styles.drawerBadgeBlueText}>{counts.classes || 0}</Text>
                  </View>
                  <Text style={styles.drawerNavArrow}>›</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.drawerNavItem, activeTab === 'tests_mgmt' && styles.drawerNavItemActive]}
                  onPress={() => { onNavigate('tests_mgmt'); onClose(); }}
                >
                  <View style={[styles.drawerNavIconBox, { backgroundColor: '#EDE9FE' }]}>
                    <GradeClipboardIcon size={18} color="#7C3AED" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.drawerNavText, activeTab === 'tests_mgmt' && styles.drawerNavTextActive]}>
                      Grade Tests
                    </Text>
                    <Text style={styles.drawerNavSubText}>Marksheet & push notify</Text>
                  </View>
                  <View style={styles.drawerBadgePurple}>
                    <Text style={styles.drawerBadgePurpleText}>{counts.tests || 0}</Text>
                  </View>
                  <Text style={styles.drawerNavArrow}>›</Text>
                </TouchableOpacity>

                {permissions.billing && (
                <TouchableOpacity
                  style={[styles.drawerNavItem, activeTab === 'billing_mgmt' && styles.drawerNavItemActive]}
                  onPress={() => { onNavigate('billing_mgmt'); onClose(); }}
                >
                  <View style={[styles.drawerNavIconBox, { backgroundColor: '#EEF2FF' }]}>
                    <BillingReceiptIcon size={18} color="#4F46E5" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.drawerNavText, activeTab === 'billing_mgmt' && styles.drawerNavTextActive]}>
                      Course Billing
                    </Text>
                    <Text style={styles.drawerNavSubText}>Admission fees & 15/3/0d alerts</Text>
                  </View>
                  <Text style={styles.drawerNavArrow}>›</Text>
                </TouchableOpacity>
                )}

                {permissions.expenses && (
                <TouchableOpacity
                  style={[styles.drawerNavItem, activeTab === 'expenses_mgmt' && styles.drawerNavItemActive]}
                  onPress={() => { onNavigate('expenses_mgmt'); onClose(); }}
                >
                  <View style={[styles.drawerNavIconBox, { backgroundColor: '#FCE7F3' }]}>
                    <ExpenseChartIcon size={18} color="#DB2777" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.drawerNavText, activeTab === 'expenses_mgmt' && styles.drawerNavTextActive]}>
                      Company & Marketing
                    </Text>
                    <Text style={styles.drawerNavSubText}>Track operations & ad expenses</Text>
                  </View>
                  <Text style={styles.drawerNavArrow}>›</Text>
                </TouchableOpacity>
                )}

                {permissions.enquiries && (
                <TouchableOpacity
                  style={[styles.drawerNavItem, activeTab === 'enquiries_mgmt' && styles.drawerNavItemActive]}
                  onPress={() => { onNavigate('enquiries_mgmt'); onClose(); }}
                >
                  <View style={[styles.drawerNavIconBox, { backgroundColor: '#E0F2FE' }]}>
                    <MegaphoneNoticeIcon size={18} color="#0284C7" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.drawerNavText, activeTab === 'enquiries_mgmt' && styles.drawerNavTextActive]}>
                      Enquiries & Leads
                    </Text>
                    <Text style={styles.drawerNavSubText}>Calls, walk-ins & response tracking</Text>
                  </View>
                  <Text style={styles.drawerNavArrow}>›</Text>
                </TouchableOpacity>
                )}
              </>
            )}

            <View style={styles.drawerDivider} />

            <Text style={styles.drawerSectionLabel}>SYSTEM ACTIONS</Text>

            {!isParent && onOpenBranding && (
              <TouchableOpacity
                style={styles.drawerActionItem}
                onPress={() => { onClose(); onOpenBranding(); }}
              >
                <View style={{ width: 24, alignItems: 'center', marginRight: 10 }}>
                  <BillingReceiptIcon size={16} color="#4338CA" />
                </View>
                <Text style={styles.drawerActionText}>Institute Logo & PDF Header</Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={styles.drawerActionItem}
              onPress={() => { onTestSound && onTestSound(); }}
            >
              <View style={{ width: 24, alignItems: 'center', marginRight: 10 }}>
                <ChimeIcon size={16} color="#4338CA" />
              </View>
              <Text style={styles.drawerActionText}>Test Notification Sound</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.drawerActionItem}
              onPress={() => { onRefresh && onRefresh(); onClose(); }}
            >
              <View style={{ width: 24, alignItems: 'center', marginRight: 10 }}>
                <SyncCycleIcon size={16} color="#4338CA" />
              </View>
              <Text style={styles.drawerActionText}>Sync & Refresh Data</Text>
            </TouchableOpacity>
          </ScrollView>

          {/* Pinned Responsive Logout Action Bar (Always visible above system bar) */}
          <View style={styles.drawerLogoutBar}>
            <TouchableOpacity
              style={styles.drawerLogoutBtn}
              onPress={() => { onClose(); onLogout && onLogout(); }}
              activeOpacity={0.8}
              accessibilityLabel="Logout from account"
            >
              <ExitDoorIcon size={16} color="#DC2626" />
              <Text style={styles.drawerLogoutBtnText}>Logout</Text>
            </TouchableOpacity>
          </View>

          {/* Drawer Footer */}
          <View style={styles.drawerFooter}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <View style={styles.drawerStatusDot} />
              <Text style={styles.drawerFooterText}>Biometric Gateway Online</Text>
            </View>
            <Text style={styles.drawerVersionText}>v1.0.0 • OTA Enabled</Text>
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

export default function App() {
  // Login form state
  const [instituteCode, setInstituteCode] = useState('');
  const [phone, setPhone] = useState('');
  const [loading, setLoading] = useState(false);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [isRestoringSession, setIsRestoringSession] = useState(true);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);

  // User session state
  const [roles, setRoles] = useState([]); // ['teacher'] or ['parent']
  const [activeRole, setActiveRole] = useState('parent'); // 'parent' or 'teacher'
  const [teacherData, setTeacherData] = useState(null);
  const [teacherSessionToken, setTeacherSessionToken] = useState(null);
  const [brandingModalVisible, setBrandingModalVisible] = useState(false);
  const [brandingFirstTimePrompt, setBrandingFirstTimePrompt] = useState(false);
  const [otpChallenge, setOtpChallenge] = useState(null);
  const [otpInput, setOtpInput] = useState('');
  const [parentBilling, setParentBilling] = useState(null);
  const [earlyExitAlarm, setEarlyExitAlarm] = useState(null);
  const ackEarlyExitIdsRef = useRef(new Set());
  const [students, setStudents] = useState([]);
  const [selectedStudent, setSelectedStudent] = useState(null);
  const [instituteMeta, setInstituteMeta] = useState(null);
  const [deviceToken, setDeviceToken] = useState(null);
  const [pushStatus, setPushStatus] = useState('checking');
  const [pushErrorReason, setPushErrorReason] = useState('');
  const [loginSlowHint, setLoginSlowHint] = useState(false);
  const [appIsActive, setAppIsActive] = useState(AppState.currentState === 'active');
  const unregisteredTokenRef = useRef(null);

  // Active navigation tab (Default to icon-based 'home')
  // Parent Tabs: 'home' | 'attendance' | 'announcements' | 'timetable' | 'tests'
  // Teacher Tabs: 'home' | 'live_feed' | 'students_mgmt' | 'teachers_mgmt' | 'early_out' | 'notices' | 'timetable_mgmt' | 'tests_mgmt' | 'billing_mgmt' | 'expenses_mgmt' | 'enquiries_mgmt'
  const [parentTab, setParentTab] = useState('home');
  const [teacherTab, setTeacherTab] = useState('home');
  const [studentsSubTab, setStudentsSubTab] = useState('directory');
  const [facultySubTab, setFacultySubTab] = useState('directory');

  const getPersistentDeviceId = useCallback(async () => {
    try {
      let existing = await AsyncStorage.getItem('@payroll_device_id');
      if (!existing) {
        existing = `mob_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
        await AsyncStorage.setItem('@payroll_device_id', existing);
      }
      return existing;
    } catch (e) {
      return `mob_temp_${Platform.OS}`;
    }
  }, []);

  const getDeviceLabel = () => {
    try {
      const parts = [Device.brand, Device.modelName || Device.deviceName].filter(Boolean);
      return parts.length > 0 ? parts.join(' ') : `${Platform.OS} Device`;
    } catch (e) {
      return `${Platform.OS} Device`;
    }
  };

  // Dynamic Keyboard Tracking (Prevent keyboard from covering forms & buttons)
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  // ScrollView refs for smooth auto-scrolling on input focus
  const earlyOutScrollRef = useRef(null);
  const noticesScrollRef = useRef(null);
  const timetableScrollRef = useRef(null);
  const testsScrollRef = useRef(null);
  const studentsScrollRef = useRef(null);
  const teachersScrollRef = useRef(null);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

    const showSub = Keyboard.addListener(showEvent, (e) => {
      setKeyboardVisible(true);
      const h = e && e.endCoordinates ? e.endCoordinates.height : 280;
      setKeyboardHeight(h);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setKeyboardVisible(false);
      setKeyboardHeight(0);
    });

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  // Handle Android Hardware Back Button navigation
  useEffect(() => {
    const onBackPress = () => {
      // 1. If sidebar drawer is open, close it
      if (isSidebarOpen) {
        setIsSidebarOpen(false);
        return true;
      }
      // 2. If modals are open, close them
      if (fullscreenTtImageUrl) {
        setFullscreenTtImageUrl(null);
        return true;
      }
      if (editingTest) {
        setEditingTest(null);
        return true;
      }
      if (cumModalVisible) {
        setCumModalVisible(false);
        return true;
      }
      // 3. If grading a test, exit grading mode back to test list
      if (selectedTestForGrading) {
        setSelectedTestForGrading(null);
        return true;
      }
      // 4. If in Teacher portal and not on home, go back to home
      if (activeRole === 'teacher' && teacherTab !== 'home') {
        setTeacherTab('home');
        return true;
      }
      // 5. If in Parent portal and not on home, go back to home
      if (activeRole === 'parent' && parentTab !== 'home') {
        setParentTab('home');
        return true;
      }
      // 6. If already on home and logged in, allow default Android back action
      return false;
    };

    const backHandlerSub = BackHandler.addEventListener('hardwareBackPress', onBackPress);
    return () => backHandlerSub.remove();
  }, [isSidebarOpen, editingTest, cumModalVisible, selectedTestForGrading, activeRole, teacherTab, parentTab]);

  // Parent Data
  const [attendanceLogs, setAttendanceLogs] = useState([]);
  const [announcements, setAnnouncements] = useState([]);
  const [timetableSlots, setTimetableSlots] = useState([]);
  const [timetableImages, setTimetableImages] = useState([]);
  const [ttImageUploading, setTtImageUploading] = useState(false);
  const [ttImageTitle, setTtImageTitle] = useState('Weekly Timetable');
  const [ttImageGrade, setTtImageGrade] = useState('');
  const [fullscreenTtImageUrl, setFullscreenTtImageUrl] = useState(null);
  const [selectedTimetableDay, setSelectedTimetableDay] = useState(
    DAYS_OF_WEEK[new Date().getDay() === 0 ? 6 : new Date().getDay() - 1]
  );
  const [cumulativeTests, setCumulativeTests] = useState(null);
  const [refreshing, setRefreshing] = useState(false);

  // Teacher Management State
  const [allStudents, setAllStudents] = useState([]);
  const [instituteClasses, setInstituteClasses] = useState([]);
  const [studentClassFilter, setStudentClassFilter] = useState('All');
  const [ttClassFilter, setTtClassFilter] = useState('All');
  const [teachersList, setTeachersList] = useState([]);
  const [livePunches, setLivePunches] = useState([]);
  const [livePunchesPage, setLivePunchesPage] = useState(1);
  const [livePunchesMeta, setLivePunchesMeta] = useState({ page: 1, total_pages: 1, total: 0, has_next: false, has_prev: false });
  const livePunchesPageRef = useRef(1);
  const [liveFeedFilter, setLiveFeedFilter] = useState('ALL'); // 'ALL' | 'TODAY' | 'ENTRY' | 'EXIT' | 'EARLY_EXIT'
  const [liveFeedSearch, setLiveFeedSearch] = useState('');
  const debouncedLiveFeedSearch = useDebouncedValue(liveFeedSearch, 220);
  const [earlyOutStudentId, setEarlyOutStudentId] = useState('');
  const [earlyOutReason, setEarlyOutReason] = useState('Medical / Sick');
  const [earlyOutNotes, setEarlyOutNotes] = useState('');
  const [earlyOutSubmitting, setEarlyOutSubmitting] = useState(false);

  // Teacher Students Directory State
  const [studentSearch, setStudentSearch] = useState('');
  const debouncedStudentSearch = useDebouncedValue(studentSearch, 220);
  const [showStudentForm, setShowStudentForm] = useState(false);
  const [editingStudentId, setEditingStudentId] = useState(null);
  const [stIdInput, setStIdInput] = useState('');
  const [stNameInput, setStNameInput] = useState('');
  const [stGradeInput, setStGradeInput] = useState('');
  const [stParentNameInput, setStParentNameInput] = useState('');
  const [stParentPhoneInput, setStParentPhoneInput] = useState('');
  const [studentSubmitting, setStudentSubmitting] = useState(false);

  // Teacher Student Cumulative Growth Modal
  const [cumModalVisible, setCumModalVisible] = useState(false);
  const [cumModalLoading, setCumModalLoading] = useState(false);
  const [cumModalStudent, setCumModalStudent] = useState(null);
  const [cumModalData, setCumModalData] = useState(null);

  // Teacher Faculty Members Form
  const [editingTeacherId, setEditingTeacherId] = useState(null);
  const [teacherNameInput, setTeacherNameInput] = useState('');
  const [teacherPhoneInput, setTeacherPhoneInput] = useState('');
  const [teacherSubjectInput, setTeacherSubjectInput] = useState('');
  const [teacherBiometricIdInput, setTeacherBiometricIdInput] = useState('');
  const [teacherAddressInput, setTeacherAddressInput] = useState('');
  const [teacherAddressDoc, setTeacherAddressDoc] = useState(null);
  const [teacherBasicInput, setTeacherBasicInput] = useState('0');
  const [teacherHraInput, setTeacherHraInput] = useState('0');
  const [teacherAllowInput, setTeacherAllowInput] = useState('0');
  const [teacherTdsInput, setTeacherTdsInput] = useState('0');
  const [teacherOtherDedInput, setTeacherOtherDedInput] = useState('0');
  const [teacherCanBilling, setTeacherCanBilling] = useState(false);
  const [teacherCanEnquiries, setTeacherCanEnquiries] = useState(false);
  const [teacherCanExpenses, setTeacherCanExpenses] = useState(false);
  const [teacherSubmitting, setTeacherSubmitting] = useState(false);
  const [detailSheetPunch, setDetailSheetPunch] = useState(null);
  const [docLoading, setDocLoading] = useState(false);
  const [docPreview, setDocPreview] = useState(null);
  const [batchCumGrade, setBatchCumGrade] = useState('All');
  const [batchCumData, setBatchCumData] = useState(null);
  const [batchCumLoading, setBatchCumLoading] = useState(false);
  const [batchCumExporting, setBatchCumExporting] = useState(false);

  const openMaskedFile = async (relativeOrFullUrl, fileName, title, extraHeaders = {}) => {
    const fullUrl = relativeOrFullUrl.startsWith('http')
      ? relativeOrFullUrl
      : `${SERVER_URL}${relativeOrFullUrl}`;
    setDocLoading(true);
    try {
      await downloadAndOpenMaskedDocument({
        url: fullUrl,
        fileName,
        title,
        headers: extraHeaders,
        onPreviewImage: (img) => setDocPreview(img),
      });
    } catch (e) {
      Alert.alert('Document Error', e?.message || 'Unable to open document.');
    } finally {
      setDocLoading(false);
    }
  };

  // Teacher Announcement Form
  const [annTitle, setAnnTitle] = useState('');
  const [annCategory, setAnnCategory] = useState('HOLIDAY');
  const [annDate, setAnnDate] = useState('');
  const [annBatchGrade, setAnnBatchGrade] = useState('');
  const [annDesc, setAnnDesc] = useState('');
  const [annSubmitting, setAnnSubmitting] = useState(false);

  // Teacher Timetable Form
  const [ttDay, setTtDay] = useState('Monday');
  const [ttDayFilter, setTtDayFilter] = useState('All');
  const [ttSubject, setTtSubject] = useState('');
  const [ttTimeSlot, setTtTimeSlot] = useState('');
  const [ttTeacher, setTtTeacher] = useState('');
  const [ttRoom, setTtRoom] = useState('');
  const [ttBatchGrade, setTtBatchGrade] = useState('');
  const [ttSubmitting, setTtSubmitting] = useState(false);

  // Teacher Tests & Grading Form
  const [teacherTests, setTeacherTests] = useState([]);
  const [selectedTestForGrading, setSelectedTestForGrading] = useState(null);
  const [testGradesMap, setTestGradesMap] = useState({});
  const [testRemarksMap, setTestRemarksMap] = useState({});
  const [savedTestScoresMap, setSavedTestScoresMap] = useState({});
  const [gradeStudentSearch, setGradeStudentSearch] = useState('');
  const debouncedGradeStudentSearch = useDebouncedValue(gradeStudentSearch, 220);
  const [newTestName, setNewTestName] = useState('');
  const [newTestSubject, setNewTestSubject] = useState('');
  const [newTestMaxMarks, setNewTestMaxMarks] = useState('100');
  const [newTestDate, setNewTestDate] = useState('');
  const [newTestGrade, setNewTestGrade] = useState('');
  const [newTestQpDoc, setNewTestQpDoc] = useState(null);
  const [newTestAsDoc, setNewTestAsDoc] = useState(null);
  const [uploadingTestDocKey, setUploadingTestDocKey] = useState('');
  const [testSubmitting, setTestSubmitting] = useState(false);

  // Teacher Edit Test Modal
  const [editingTest, setEditingTest] = useState(null);
  const [editTestName, setEditTestName] = useState('');
  const [editTestSubject, setEditTestSubject] = useState('');
  const [editTestMaxMarks, setEditTestMaxMarks] = useState('100');
  const [editTestDate, setEditTestDate] = useState('');
  const [editTestGrade, setEditTestGrade] = useState('');
  const [editTestSubmitting, setEditTestSubmitting] = useState(false);

  // Sync push token to server with retry (handles Render cold starts & transient network drops)
  const syncPushTokenToServer = useCallback(async (tokenToSync, instCode, userPhone) => {
    if (!tokenToSync || !instCode || !userPhone) return false;
    const cleanCode = instCode.trim().toLowerCase();
    const cleanPhone = userPhone.trim();
    let lastErr = null;

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetchWithTimeout(
          `${SERVER_URL}/api/parents/register-token`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              institute_code: cleanCode,
              parent_phone: cleanPhone,
              expo_push_token: tokenToSync,
            }),
          },
          15000
        );

        if (!res.ok) {
          const errJson = await res.json().catch(() => ({}));
          throw new Error(errJson.detail || `Server returned status ${res.status}`);
        }

        setPushStatus('connected');
        setPushErrorReason('');
        console.log('Push token synced to server for:', cleanPhone);
        return true;
      } catch (e) {
        lastErr = e;
        console.log(`Push token sync attempt ${attempt + 1} error:`, e?.message || e);
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
        }
      }
    }

    setPushStatus('sync_failed');
    setPushErrorReason(lastErr?.message || 'Could not sync push token with server.');
    return false;
  }, []);

  const unregisterPushTokenFromServer = useCallback(async (tokenToClear, clearTeacher = false) => {
    if (!tokenToClear) return false;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetchWithTimeout(
          `${SERVER_URL}/api/parents/unregister-token`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ expo_push_token: tokenToClear, clear_teacher: !!clearTeacher }),
          },
          15000
        );
        if (res.ok) {
          unregisteredTokenRef.current = tokenToClear;
          console.log('Push token unregistered from server');
          return true;
        }
      } catch (e) {
        console.log(`Push token unregister attempt ${attempt + 1} error:`, e?.message || e);
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
        }
      }
    }
    return false;
  }, []);

  const silentGetExistingPushToken = useCallback(async () => {
    if (!Device.isDevice) return null;
    try {
      const { status: existingStatus } = await Notifications.getPermissionsAsync();
      if (existingStatus !== 'granted') return null;
      const projectId =
        Constants?.expoConfig?.extra?.eas?.projectId ??
        Constants?.easConfig?.projectId;
      try {
        const expoTokenData = await Notifications.getExpoPushTokenAsync(
          projectId ? { projectId } : undefined
        );
        return expoTokenData?.data || null;
      } catch (e) {
        const fallback = await Notifications.getExpoPushTokenAsync();
        return fallback?.data || null;
      }
    } catch (e) {
      return null;
    }
  }, []);

  const ensurePushToken = useCallback(async () => {
    setPushStatus('checking');
    const result = await registerForPushNotificationsAsync();
    if (result?.token) {
      setDeviceToken(result.token);
      setPushStatus('connected');
      setPushErrorReason('');
      return result.token;
    }
    setPushStatus(result?.status || 'error');
    setPushErrorReason(result?.reason || 'Unable to generate push notification token.');
    return null;
  }, []);

  // Restore session on app launch
  useEffect(() => {
    const restoreSession = async () => {
      try {
        const savedSession = await AsyncStorage.getItem('@auth_session');
        if (savedSession) {
          const parsed = JSON.parse(savedSession);
          const { instituteCode: savedCode, phone: savedPhone, selectedStudentId, sessionToken: savedToken, activeRole: savedRole } = parsed;
          if (savedCode && savedPhone) {
            setInstituteCode(savedCode);
            setPhone(savedPhone);

            const existingToken = await silentGetExistingPushToken();
            if (existingToken) {
              setDeviceToken(existingToken);
            }

            // If Payroll Admin / Teacher has a saved signed sessionToken, validate it via /auth/me
            if (savedRole === 'teacher' && savedToken) {
              const meRes = await fetchWithTimeout(
                `${SERVER_URL}/api/institutes/${savedCode.trim().toLowerCase()}/auth/me`,
                { headers: { 'X-Teacher-Token': savedToken } },
                25000
              );
              if (meRes.ok) {
                const meData = await meRes.json();
                const metaRes = await fetchWithTimeout(
                  `${SERVER_URL}/api/institutes/${savedCode.trim().toLowerCase()}/meta`,
                  {},
                  20000
                );
                const metaJson = metaRes.ok ? await metaRes.json() : { code: savedCode, name: savedCode.toUpperCase() };
                _authSnapshot = { isLoggedIn: true, activeRole: 'teacher' };
                setRoles(['teacher']);
                setActiveRole('teacher');
                setTeacherData(meData.teacher || null);
                setTeacherSessionToken(savedToken);
                setInstituteMeta(metaJson);
                loadTeacherData(savedCode, savedToken);
                if (existingToken) {
                  syncPushTokenToServer(existingToken, savedCode, savedPhone);
                }
                setIsLoggedIn(true);
                return;
              }
              if (meRes.status === 401) {
                await AsyncStorage.removeItem('@auth_session');
                return;
              }
            }

            const devId = await getPersistentDeviceId();
            const res = await fetchWithTimeout(
              `${SERVER_URL}/api/institutes/${savedCode.trim().toLowerCase()}/auth/login`,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  phone: savedPhone.trim(),
                  expo_push_token: existingToken || undefined,
                  device_id: devId,
                  device_label: getDeviceLabel(),
                }),
              },
              35000
            );

            if (res.ok) {
              const data = await res.json();
              if (data.otp_required) {
                setOtpChallenge({
                  cleanCode: savedCode.trim().toLowerCase(),
                  cleanPhone: savedPhone.trim(),
                  existingToken,
                  delivery_hint: data.delivery_hint,
                  device_mismatch: !!data.device_mismatch,
                  teacher_name: data.teacher_name,
                });
                return;
              }
              const isTeacher = data.roles?.includes('teacher');
              const roleToSet = isTeacher ? 'teacher' : 'parent';

              _authSnapshot = { isLoggedIn: true, activeRole: roleToSet };
              setRoles(data.roles || ['parent']);
              setActiveRole(roleToSet);
              setInstituteMeta(data.institute);
              setTeacherData(data.teacher || null);
              setTeacherSessionToken(data.session_token || null);
              setStudents(data.students || []);

              if (roleToSet === 'teacher') {
                loadTeacherData(savedCode, data.session_token || null);
                if (existingToken) {
                  unregisteredTokenRef.current = existingToken;
                }
              } else if (Array.isArray(data.students) && data.students.length > 0) {
                const matched = selectedStudentId
                  ? data.students.find((s) => s.student_id === selectedStudentId)
                  : data.students[0];
                const active = matched || data.students[0];
                setSelectedStudent(active);
                loadStudentData(active.student_id, savedCode, savedPhone);
              }

              setIsLoggedIn(true);

              if (roleToSet === 'parent' && !existingToken) {
                await ensurePushToken();
              }
            }
          }
        }
      } catch (err) {
        console.log('Session restore error:', err);
      } finally {
        setIsRestoringSession(false);
      }
    };

    restoreSession();
  }, []);

  // Check for OTA updates
  useEffect(() => {
    async function checkForOTAUpdate() {
      if (__DEV__) return;
      try {
        const update = await Updates.checkForUpdateAsync();
        if (update.isAvailable) {
          await Updates.fetchUpdateAsync();
          Alert.alert(
            'App Updated',
            'A new version has been downloaded. The app will restart to apply the update.',
            [{ text: 'Restart', onPress: () => Updates.reloadAsync() }]
          );
        }
      } catch (e) {
        console.log('OTA update check error:', e);
      }
    }
    checkForOTAUpdate();
  }, []);

  // Ask faculty once on opening to configure Institute Logo & Payslip Header if not yet set
  useEffect(() => {
    if (!isLoggedIn || activeRole !== 'teacher' || !instituteMeta || !instituteCode) return;
    if (instituteMeta.branding_configured) return;
    const cleanCode = instituteCode.trim().toLowerCase();
    AsyncStorage.getItem(`@branding_prompted_${cleanCode}`)
      .then((seen) => {
        if (!seen) {
          setBrandingFirstTimePrompt(true);
          setBrandingModalVisible(true);
        }
      })
      .catch(() => {});
  }, [isLoggedIn, activeRole, instituteMeta, instituteCode]);

  // Keep module-level auth snapshot updated & cancel any early-exit alarm if role leaves parent
  useEffect(() => {
    _authSnapshot = { isLoggedIn, activeRole };
    if (!isLoggedIn || activeRole !== 'parent') {
      Vibration.cancel();
      setEarlyExitAlarm(null);
    }
  }, [isLoggedIn, activeRole]);

  const maybeTriggerEarlyExitAlarm = useCallback(
    async (eventInfo, { checkAgeWindowMs = 10 * 60 * 1000 } = {}) => {
      if (!_authSnapshot.isLoggedIn || _authSnapshot.activeRole !== 'parent') return;
      if (!eventInfo || !eventInfo.isEarlyExit) return;

      const targetSid = String(eventInfo.studentId || '').trim();
      if (targetSid && Array.isArray(students) && students.length > 0) {
        const ownsStudent = students.some((s) => String(s.student_id) === targetSid);
        if (!ownsStudent) return;
      }

      if (checkAgeWindowMs && eventInfo.punchTime) {
        const ptMs = new Date(eventInfo.punchTime).getTime();
        if (!Number.isNaN(ptMs) && Date.now() - ptMs > checkAgeWindowMs) {
          return;
        }
      }

      const ackKey = eventInfo.recordId
        ? `rec_${eventInfo.recordId}`
        : `ts_${targetSid}_${eventInfo.punchTime || eventInfo.departedAt || ''}`;

      if (ackEarlyExitIdsRef.current.has(ackKey)) return;

      try {
        const storedRaw = await AsyncStorage.getItem('@ack_early_exit_ids');
        if (storedRaw) {
          const parsed = JSON.parse(storedRaw);
          if (Array.isArray(parsed)) {
            parsed.forEach((k) => ackEarlyExitIdsRef.current.add(k));
            if (ackEarlyExitIdsRef.current.has(ackKey)) return;
          }
        }
      } catch (e) {}

      setEarlyExitAlarm({
        ...eventInfo,
        ackKey,
      });
    },
    [students]
  );

  const acknowledgeEarlyExitAlarm = useCallback(async (alarmEvent) => {
    Vibration.cancel();
    setEarlyExitAlarm(null);
    const ackKey = alarmEvent?.ackKey;
    if (!ackKey) return;
    ackEarlyExitIdsRef.current.add(ackKey);
    try {
      const list = Array.from(ackEarlyExitIdsRef.current).slice(-50);
      await AsyncStorage.setItem('@ack_early_exit_ids', JSON.stringify(list));
    } catch (e) {}
  }, []);

  // Register push token on launch only if not logged in as teacher
  useEffect(() => {
    if (!isRestoringSession && activeRole === 'parent') {
      ensurePushToken();
    } else if (!isRestoringSession && !deviceToken) {
      silentGetExistingPushToken().then((t) => {
        if (t) setDeviceToken(t);
      });
    }
  }, [isRestoringSession, activeRole, deviceToken, ensurePushToken, silentGetExistingPushToken]);

  // Track foreground state, re-check parent push registration, and ensure teacher token stays unregistered
  useEffect(() => {
    const sub = AppState.addEventListener('change', async (nextState) => {
      const active = nextState === 'active';
      setAppIsActive(active);
      if (!active || !isLoggedIn) return;

      if (activeRole === 'parent') {
        if (!deviceToken) {
          await ensurePushToken();
        } else if (pushStatus !== 'connected' && instituteCode && phone) {
          syncPushTokenToServer(deviceToken, instituteCode, phone);
        }
        if (selectedStudent && instituteCode) {
          fetchAttendance(selectedStudent.student_id, instituteCode, 20, true);
        }
      } else if (activeRole === 'teacher') {
        const tok = deviceToken || (await silentGetExistingPushToken());
        if (tok && unregisteredTokenRef.current !== tok) {
          unregisterPushTokenFromServer(tok);
        }
        if (instituteCode && (teacherTab === 'home' || teacherTab === 'live_feed')) {
          fetchLivePunches(instituteCode);
        }
      }
    });
    return () => sub.remove();
  }, [
    isLoggedIn,
    activeRole,
    deviceToken,
    pushStatus,
    instituteCode,
    phone,
    selectedStudent,
    teacherTab,
    ensurePushToken,
    silentGetExistingPushToken,
    syncPushTokenToServer,
    unregisterPushTokenFromServer,
  ]);

  // Sync push token ONLY when activeRole === 'parent'; actively clear token for teacher accounts
  useEffect(() => {
    if (!isLoggedIn || !deviceToken) return;
    if (activeRole === 'parent') {
      unregisteredTokenRef.current = null;
      if (instituteCode && phone) {
        syncPushTokenToServer(deviceToken, instituteCode, phone);
      }
    } else {
      unregisterPushTokenFromServer(deviceToken);
    }
  }, [isLoggedIn, activeRole, deviceToken, instituteCode, phone, syncPushTokenToServer, unregisterPushTokenFromServer]);

  // Instant foreground & tap-to-open handlers for Parent Portal (including 5-min Early Exit Alarm)
  useEffect(() => {
    if (!isLoggedIn || activeRole !== 'parent' || !selectedStudent || !instituteCode) return;

    const triggerFromNotificationContent = (content, enforceAge = true) => {
      const data = content?.data || {};
      const c = instituteCode.trim().toLowerCase();
      if (data.type === 'EARLY_EXIT' || data.is_early_exit) {
        const matchedStudent =
          students.find((s) => String(s.student_id) === String(data.student_id || '')) || selectedStudent;
        maybeTriggerEarlyExitAlarm(
          {
            isEarlyExit: true,
            recordId: data.record_id || null,
            studentId: data.student_id || matchedStudent?.student_id || '',
            studentName: data.student_name || matchedStudent?.name || 'Student',
            instituteName: data.institute_name || instituteMeta?.name || c.toUpperCase(),
            institutePhone: data.institute_phone || instituteMeta?.contact_phone || '',
            reason: data.reason || 'Early departure recorded by institute',
            notes: data.notes || '',
            departedAt: data.departed_at || '',
            punchTime: data.punch_time || new Date().toISOString(),
          },
          { checkAgeWindowMs: enforceAge ? 10 * 60 * 1000 : null }
        );
        fetchAttendance(selectedStudent.student_id, c, 20, true);
      } else if (data.type === 'ANNOUNCEMENT') {
        fetchAnnouncements(c);
      } else if (data.type === 'TEST_RESULT') {
        fetchCumulativeTests(selectedStudent.student_id, c);
      } else {
        fetchAttendance(selectedStudent.student_id, c, 20, true);
      }
    };

    const sub = Notifications.addNotificationReceivedListener((notification) => {
      triggerFromNotificationContent(notification?.request?.content, true);
    });

    const tapSub = Notifications.addNotificationResponseReceivedListener((response) => {
      triggerFromNotificationContent(response?.notification?.request?.content, false);
    });

    Notifications.getLastNotificationResponseAsync()
      .then((lastResp) => {
        if (lastResp?.notification?.request?.content) {
          const data = lastResp.notification.request.content.data || {};
          if (data.type === 'EARLY_EXIT' || data.is_early_exit) {
            triggerFromNotificationContent(lastResp.notification.request.content, true);
          }
        }
      })
      .catch(() => {});

    return () => {
      sub.remove();
      tapSub.remove();
    };
  }, [isLoggedIn, activeRole, selectedStudent, students, instituteCode, instituteMeta, maybeTriggerEarlyExitAlarm]);

  // Smart fallback polling for Parent biometric attendance (30s, foreground & relevant tabs only; Render caches reads)
  useEffect(() => {
    if (
      !isLoggedIn ||
      !selectedStudent ||
      activeRole !== 'parent' ||
      !appIsActive ||
      (parentTab !== 'home' && parentTab !== 'attendance')
    ) {
      return;
    }

    let lastKnownPunchId = null;

    const pollInterval = setInterval(async () => {
      try {
        const res = await fetchWithTimeout(
          `${SERVER_URL}/api/institutes/${instituteCode.trim().toLowerCase()}/students/${selectedStudent.student_id}/attendance?limit=20`,
          {},
          5000
        );
        if (!res.ok) return;
        const logs = await res.json();
        if (Array.isArray(logs) && logs.length > 0) {
          const latest = logs[0];
          if (lastKnownPunchId === null) {
            lastKnownPunchId = latest.id;
            if (latest.is_early_exit) {
              maybeTriggerEarlyExitAlarm(
                {
                  isEarlyExit: true,
                  recordId: latest.id,
                  studentId: selectedStudent.student_id,
                  studentName: selectedStudent.name,
                  instituteName: instituteMeta?.name || instituteCode.toUpperCase(),
                  institutePhone: instituteMeta?.contact_phone || '',
                  reason: latest.reason || 'Early departure recorded by institute',
                  notes: latest.notes || '',
                  departedAt: latest.punch_time
                    ? new Date(latest.punch_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                    : '',
                  punchTime: latest.punch_time,
                },
                { checkAgeWindowMs: 5 * 60 * 1000 }
              );
            }
          } else if (latest.id !== lastKnownPunchId) {
            lastKnownPunchId = latest.id;
            setAttendanceLogs((prev) => deduplicatePunchesByBuffer([...logs, ...prev]));

            if (latest.is_early_exit) {
              maybeTriggerEarlyExitAlarm(
                {
                  isEarlyExit: true,
                  recordId: latest.id,
                  studentId: selectedStudent.student_id,
                  studentName: selectedStudent.name,
                  instituteName: instituteMeta?.name || instituteCode.toUpperCase(),
                  institutePhone: instituteMeta?.contact_phone || '',
                  reason: latest.reason || 'Early departure recorded by institute',
                  notes: latest.notes || '',
                  departedAt: latest.punch_time
                    ? new Date(latest.punch_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                    : '',
                  punchTime: latest.punch_time,
                },
                { checkAgeWindowMs: 5 * 60 * 1000 }
              );
              return;
            }

            try {
              const isEntry = latest.punch_type === 'ENTRY';
              Vibration.vibrate([0, 500, 200, 500]);
              await Notifications.scheduleNotificationAsync({
                content: {
                  title: isEntry ? 'Student Check-In Verified' : 'Student Check-Out Verified',
                  body: isEntry
                    ? `${selectedStudent.name} entered ${selectedStudent.institute_name || 'Center'}.`
                    : `${selectedStudent.name} has left the center.`,
                  sound: 'default',
                  channelId: 'attendance-alerts',
                  priority: Notifications.AndroidNotificationPriority.MAX,
                },
                trigger: null,
              });
            } catch (notifErr) {
              console.log('Notification trigger error:', notifErr);
            }
          }
        }
      } catch (err) {
        // silent polling
      }
    }, 30000);

    return () => clearInterval(pollInterval);
  }, [isLoggedIn, selectedStudent, instituteCode, instituteMeta, activeRole, appIsActive, parentTab, maybeTriggerEarlyExitAlarm]);

  // Smart polling for Teacher live biometric feed (15s, foreground & home/live_feed tabs only; Render caches reads)
  useEffect(() => {
    if (
      !isLoggedIn ||
      activeRole !== 'teacher' ||
      !instituteCode ||
      !appIsActive ||
      (teacherTab !== 'home' && teacherTab !== 'live_feed')
    ) {
      return;
    }

    const pollInterval = setInterval(() => {
      if (livePunchesPageRef.current === 1) {
        fetchLivePunches(instituteCode, 1);
      }
    }, 15000);

    return () => clearInterval(pollInterval);
  }, [isLoggedIn, activeRole, instituteCode, appIsActive, teacherTab]);

  async function registerForPushNotificationsAsync() {
    if (Platform.OS === 'android') {
      try {
        await Notifications.setNotificationChannelAsync('attendance-alerts', {
          name: 'Loud Attendance Alerts',
          importance: Notifications.AndroidImportance.MAX,
          sound: 'default',
          vibrationPattern: [0, 500, 250, 500, 250, 500],
          lightColor: '#4338CA',
          enableLights: true,
          enableVibrate: true,
          showBadge: true,
          lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
        });

        await Notifications.setNotificationChannelAsync('early-exit-alarm', {
          name: 'Urgent Early Exit Alarm',
          description: 'Full-priority continuous vibrating alarm strictly for early student departures.',
          importance: Notifications.AndroidImportance.MAX,
          sound: 'default',
          audioAttributes: {
            usage: Notifications.AndroidAudioUsage.ALARM,
            contentType: Notifications.AndroidAudioContentType.SONIFICATION,
            flags: { enforceAudibility: true },
          },
          bypassDnd: true,
          vibrationPattern: [
            0, 900, 300, 900, 300, 900, 300, 900, 300, 900,
            300, 900, 300, 900, 300, 900, 300, 900, 300, 900,
          ],
          lightColor: '#DC2626',
          enableLights: true,
          enableVibrate: true,
          showBadge: true,
          lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
        });
      } catch (channelErr) {
        console.log('Channel setup error:', channelErr);
      }
    }

    if (!Device.isDevice) {
      return {
        token: null,
        status: 'unavailable',
        reason: 'Push alerts require a physical Android/iPhone device.',
      };
    }

    try {
      const { status: existingStatus } = await Notifications.getPermissionsAsync();
      let finalStatus = existingStatus;
      if (existingStatus !== 'granted') {
        const { status } = await Notifications.requestPermissionsAsync();
        finalStatus = status;
      }

      if (finalStatus !== 'granted') {
        return {
          token: null,
          status: 'denied',
          reason: 'Notifications are disabled. Enable them in phone Settings to stay connected.',
        };
      }

      const projectId =
        Constants?.expoConfig?.extra?.eas?.projectId ??
        Constants?.easConfig?.projectId;

      let token = null;
      try {
        const expoTokenData = await Notifications.getExpoPushTokenAsync(
          projectId ? { projectId } : undefined
        );
        token = expoTokenData?.data || null;
      } catch (pushErr) {
        try {
          const fallbackToken = await Notifications.getExpoPushTokenAsync();
          token = fallbackToken?.data || null;
        } catch (fallbackErr) {
          return {
            token: null,
            status: 'error',
            reason:
              fallbackErr?.message ||
              pushErr?.message ||
              'Failed to generate push token. Make sure you are using the latest app build.',
          };
        }
      }

      if (!token) {
        return {
          token: null,
          status: 'error',
          reason: 'Device returned an empty push token.',
        };
      }

      return { token, status: 'connected', reason: '' };
    } catch (deviceErr) {
      console.error('Push registration error:', deviceErr);
      return {
        token: null,
        status: 'error',
        reason: deviceErr?.message || 'Push registration failed on this device.',
      };
    }
  }

  const completeAuthenticatedLogin = async (data, cleanCode, cleanPhone, existingToken) => {
    const userRoles = data.roles || ['parent'];
    const isTeacher = userRoles.includes('teacher');
    const chosenRole = isTeacher ? 'teacher' : 'parent';

    _authSnapshot = { isLoggedIn: true, activeRole: chosenRole };
    setRoles(userRoles);
    setActiveRole(chosenRole);
    setInstituteMeta(data.institute);
    setTeacherData(data.teacher || null);
    setTeacherSessionToken(data.session_token || null);
    setStudents(data.students || []);
    Vibration.cancel();
    setEarlyExitAlarm(null);
    setOtpChallenge(null);
    setOtpInput('');

    setParentTab('home');
    setTeacherTab('home');

    let firstStudent = null;
    if (chosenRole === 'teacher') {
      loadTeacherData(cleanCode, data.session_token || null);
      if (existingToken) {
        unregisteredTokenRef.current = existingToken;
      }
    } else if (Array.isArray(data.students) && data.students.length > 0) {
      firstStudent = data.students[0];
      setSelectedStudent(firstStudent);
      loadStudentData(firstStudent.student_id, cleanCode, cleanPhone);
    }

    setIsLoggedIn(true);

    await AsyncStorage.setItem(
      '@auth_session',
      JSON.stringify({
        instituteCode: cleanCode,
        phone: cleanPhone,
        activeRole: chosenRole,
        sessionToken: data.session_token || null,
        selectedStudentId: firstStudent ? firstStudent.student_id : null,
      })
    );

    if (chosenRole === 'parent' && !existingToken) {
      await ensurePushToken();
    } else if (chosenRole === 'teacher') {
      if (existingToken) {
        unregisterPushTokenFromServer(existingToken, false);
      } else {
        const tok = await ensurePushToken();
        if (tok) syncPushTokenToServer(tok, cleanCode, cleanPhone);
      }
    }
  };

  // Unified Login
  const handleLogin = async () => {
    const cleanCode = instituteCode.trim().toLowerCase();
    const cleanPhone = phone.trim();

    if (!cleanCode) {
      Alert.alert('Required', 'Please enter your Coaching Institute Code.');
      return;
    }
    if (!cleanPhone) {
      Alert.alert('Required', 'Please enter your registered mobile number.');
      return;
    }

    setLoading(true);
    setLoginSlowHint(false);
    const slowTimer = setTimeout(() => setLoginSlowHint(true), 5000);
    try {
      const devId = await getPersistentDeviceId();
      const existingToken = deviceToken || (await silentGetExistingPushToken()) || (await ensurePushToken());
      if (existingToken && !deviceToken) {
        setDeviceToken(existingToken);
      }

      const res = await fetchWithTimeout(
        `${SERVER_URL}/api/institutes/${cleanCode}/auth/login`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            phone: cleanPhone,
            expo_push_token: existingToken || undefined,
            device_id: devId,
            device_label: getDeviceLabel(),
          }),
        },
        40000
      );

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.detail || `Login failed (status ${res.status})`);
      }

      const data = await res.json();
      if (data.otp_required) {
        setOtpInput('');
        setOtpChallenge({
          cleanCode,
          cleanPhone,
          existingToken,
          delivery_hint: data.delivery_hint,
          device_mismatch: !!data.device_mismatch,
          teacher_name: data.teacher_name,
        });
        return;
      }

      await completeAuthenticatedLogin(data, cleanCode, cleanPhone, existingToken);
    } catch (err) {
      Alert.alert('Login Failed', err.message || 'Unable to connect to server.');
    } finally {
      clearTimeout(slowTimer);
      setLoginSlowHint(false);
      setLoading(false);
    }
  };

  const handleVerifyOtp = async () => {
    if (!otpChallenge) return;
    const cleanOtp = otpInput.trim();
    if (!cleanOtp) {
      Alert.alert('Required', 'Enter the 6-digit OTP, Authenticator TOTP, or Security PIN.');
      return;
    }

    setLoading(true);
    try {
      const devId = await getPersistentDeviceId();
      const pushTok =
        otpChallenge.existingToken ||
        deviceToken ||
        (await silentGetExistingPushToken()) ||
        (await ensurePushToken());

      const res = await fetchWithTimeout(
        `${SERVER_URL}/api/institutes/${otpChallenge.cleanCode}/auth/verify-otp`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            phone: otpChallenge.cleanPhone,
            otp: cleanOtp,
            device_id: devId,
            device_label: getDeviceLabel(),
            expo_push_token: pushTok || undefined,
          }),
        },
        30000
      );

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.detail || 'OTP verification failed');
      }

      const data = await res.json();
      await completeAuthenticatedLogin(
        data,
        otpChallenge.cleanCode,
        otpChallenge.cleanPhone,
        pushTok
      );
    } catch (err) {
      Alert.alert('Verification Failed', err.message || 'Invalid OTP or security code.');
    } finally {
      setLoading(false);
    }
  };

  const handleLogout = async () => {
    const tokenToClear = deviceToken || (await silentGetExistingPushToken());
    if (tokenToClear) {
      await unregisterPushTokenFromServer(tokenToClear, true);
    }
    _authSnapshot = { isLoggedIn: false, activeRole: 'parent' };
    try {
      await AsyncStorage.removeItem('@auth_session');
    } catch (e) {}
    setIsLoggedIn(false);
    setRoles([]);
    setActiveRole('parent');
    setTeacherData(null);
    setTeacherSessionToken(null);
    setBrandingModalVisible(false);
    setBrandingFirstTimePrompt(false);
    Vibration.cancel();
    setEarlyExitAlarm(null);
    setOtpChallenge(null);
    setOtpInput('');
    setParentBilling(null);
    setStudents([]);
    setSelectedStudent(null);
    setAttendanceLogs([]);
    setAnnouncements([]);
    setTimetableSlots([]);
    setTimetableImages([]);
    setFullscreenTtImageUrl(null);
    setCumulativeTests(null);
    setAllStudents([]);
    setInstituteClasses([]);
    setStudentClassFilter('All');
    setTtClassFilter('All');
    setTeachersList([]);
    setLivePunches([]);
    setTeacherTests([]);
    setSelectedTestForGrading(null);
    setEditingTest(null);
    setCumModalVisible(false);
    setParentTab('home');
    setTeacherTab('home');
    setPushStatus('checking');
    setPushErrorReason('');
  };

  const fetchParentBilling = async (studentId, code, parentPhoneVal) => {
    const c = (code || instituteCode || '').trim().toLowerCase();
    const ph = (parentPhoneVal || phone || '').trim();
    if (!c || !studentId || !ph) return;
    try {
      const res = await fetchWithTimeout(
        `${SERVER_URL}/api/institutes/${c}/students/${encodeURIComponent(studentId)}/billing?parent_phone=${encodeURIComponent(ph)}`,
        {},
        15000
      );
      if (res.ok) {
        const data = await res.json();
        setParentBilling(data && data.has_billing ? data : null);
      } else {
        setParentBilling(null);
      }
    } catch (e) {
      setParentBilling(null);
    }
  };

  const fetchInstituteMeta = async (code) => {
    const c = (code || instituteCode || '').trim().toLowerCase();
    if (!c) return;
    try {
      const res = await fetchWithTimeout(`${SERVER_URL}/api/institutes/${c}/meta`, {}, 8000);
      if (res.ok) {
        const meta = await res.json();
        if (meta && meta.code) setInstituteMeta(meta);
      }
    } catch (e) {
      // Keep existing cached metadata on transient network hiccup
    }
  };

  // Load all student/parent dashboard data
  const loadStudentData = async (studentId, code, parentPhoneVal) => {
    const c = (code || instituteCode || '').trim().toLowerCase();
    if (!c || !studentId) return;

    fetchInstituteMeta(c);
    fetchAttendance(studentId, c);
    fetchAnnouncements(c);
    fetchTimetable(c);
    fetchCumulativeTests(studentId, c);
    fetchParentBilling(studentId, c, parentPhoneVal);
  };

  const getClassDropdownOptions = ({ includeAll = true, ensureValue = '' } = {}) => {
    const opts = [];
    if (includeAll) {
      opts.push({
        value: 'All',
        label: 'All Classes (Institute-Wide)',
        subLabel: 'Applies to all enrolled batches',
        icon: null,
      });
    }
    const seen = new Set(['all']);
    (instituteClasses || []).forEach((cls) => {
      const name = (cls.name || '').trim();
      if (!name) return;
      const key = name.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      const cnt = cls.student_count || 0;
      opts.push({
        value: name,
        label: name,
        subLabel: cls.description ? `${cls.description} (${cnt} students)` : `${cnt} student${cnt === 1 ? '' : 's'}`,
        badge: `${cnt}`,
        icon: null,
      });
    });
    const cur = (ensureValue || '').trim();
    if (cur && !seen.has(cur.toLowerCase())) {
      opts.push({
        value: cur,
        label: cur,
        subLabel: 'Existing batch assignment',
        icon: null,
      });
    }
    return opts;
  };

  const fetchTeacherMe = async (code, tokenOverride = null) => {
    const c = (code || instituteCode || '').trim().toLowerCase();
    const tok = tokenOverride || teacherSessionToken || '';
    if (!c || !tok) return;
    try {
      const res = await fetchWithTimeout(
        `${SERVER_URL}/api/institutes/${c}/auth/me`,
        { headers: { 'X-Teacher-Token': tok } },
        8000
      );
      if (res.ok) {
        const data = await res.json();
        if (data?.teacher) {
          setTeacherData(data.teacher);
          const isAdm = !!data.teacher.is_payroll_admin;
          setTeacherTab((cur) => {
            if (cur === 'billing_mgmt' && !(isAdm || data.teacher.can_access_billing)) return 'home';
            if (cur === 'enquiries_mgmt' && !(isAdm || data.teacher.can_access_enquiries)) return 'home';
            if (cur === 'expenses_mgmt' && !(isAdm || data.teacher.can_access_expenses)) return 'home';
            return cur;
          });
        }
      }
    } catch (e) {}
  };

  // Load all teacher dashboard data
  const loadTeacherData = async (code, tokenOverride = null) => {
    const c = (code || instituteCode || '').trim().toLowerCase();
    if (!c) return;

    fetchInstituteMeta(c);
    fetchTeacherMe(c, tokenOverride);
    fetchInstituteStudents(c);
    fetchInstituteClasses(c);
    fetchTeachersList(c, tokenOverride);
    fetchLivePunches(c);
    fetchAnnouncements(c);
    fetchTimetable(c);
    fetchTeacherTests(c);
  };

  const deduplicatePunchesByBuffer = (items, bufferMs = 5 * 60 * 1000) => {
    if (!Array.isArray(items)) return [];
    const asc = [...items].sort((a, b) => {
      const ta = a.punch_time ? new Date(a.punch_time).getTime() : 0;
      const tb = b.punch_time ? new Date(b.punch_time).getTime() : 0;
      if (ta !== tb) return ta - tb;
      return (a.id || 0) - (b.id || 0);
    });
    const lastKeptByStudent = {};
    const kept = [];
    asc.forEach((p) => {
      const sid = String(p.student_id || '');
      const t = p.punch_time ? new Date(p.punch_time).getTime() : 0;
      const prevT = lastKeptByStudent[sid];
      if (prevT !== undefined && !Number.isNaN(t) && !Number.isNaN(prevT)) {
        const isSameTs = t === prevT;
        const withinBuffer = t - prevT < bufferMs;
        if (isSameTs || (!p.is_early_exit && withinBuffer)) {
          return;
        }
      }
      lastKeptByStudent[sid] = t;
      kept.push(p);
    });
    return kept.sort((a, b) => {
      const ta = a.punch_time ? new Date(a.punch_time).getTime() : 0;
      const tb = b.punch_time ? new Date(b.punch_time).getTime() : 0;
      if (tb !== ta) return tb - ta;
      return (b.id || 0) - (a.id || 0);
    });
  };

  const fetchAttendance = async (studentId, code, limit = 100, mergeExisting = false) => {
    const c = (code || instituteCode || '').trim().toLowerCase();
    try {
      const res = await fetchWithTimeout(
        `${SERVER_URL}/api/institutes/${c}/students/${studentId}/attendance?limit=${limit}`,
        {},
        8000
      );
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) {
          if (mergeExisting) {
            setAttendanceLogs((prev) => deduplicatePunchesByBuffer([...data, ...prev]));
          } else {
            setAttendanceLogs(deduplicatePunchesByBuffer(data));
          }
          const top = data[0];
          if (top && top.is_early_exit && _authSnapshot.activeRole === 'parent') {
            maybeTriggerEarlyExitAlarm(
              {
                isEarlyExit: true,
                recordId: top.id,
                studentId: String(studentId),
                studentName: selectedStudent?.name || `Student #${studentId}`,
                instituteName: instituteMeta?.name || c.toUpperCase(),
                institutePhone: instituteMeta?.contact_phone || '',
                reason: top.reason || 'Early departure recorded by institute',
                notes: top.notes || '',
                departedAt: top.punch_time
                  ? new Date(top.punch_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                  : '',
                punchTime: top.punch_time,
              },
              { checkAgeWindowMs: 5 * 60 * 1000 }
            );
          }
        }
      }
    } catch (e) {
      console.log('Error fetching attendance:', e);
    }
  };

  const fetchAnnouncements = async (code) => {
    const c = (code || instituteCode || '').trim().toLowerCase();
    try {
      const res = await fetchWithTimeout(`${SERVER_URL}/api/institutes/${c}/announcements`, {}, 8000);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) setAnnouncements(data);
      }
    } catch (e) {
      console.log('Error fetching announcements:', e);
    }
  };

  const fetchTimetable = async (code) => {
    const c = (code || instituteCode || '').trim().toLowerCase();
    try {
      const [slotsRes, imgsRes] = await Promise.all([
        fetchWithTimeout(`${SERVER_URL}/api/institutes/${c}/timetable`, {}, 8000),
        fetchWithTimeout(`${SERVER_URL}/api/institutes/${c}/timetable-images`, {}, 8000),
      ]);
      if (slotsRes.ok) {
        const data = await slotsRes.json();
        if (Array.isArray(data)) setTimetableSlots(data);
      }
      if (imgsRes.ok) {
        const imgs = await imgsRes.json();
        if (Array.isArray(imgs)) setTimetableImages(imgs);
      }
    } catch (e) {
      console.log('Error fetching timetable:', e);
    }
  };

  const handlePickAndUploadTimetableImage = async () => {
    const c = (instituteCode || '').trim().toLowerCase();
    if (!c) return;
    if (!ttImageGrade.trim()) {
      Alert.alert('Class / Batch Required', 'Please select a Class / Batch from the dropdown before uploading the timetable image.');
      return;
    }

    let ImagePicker;
    try {
      ImagePicker = require('expo-image-picker');
    } catch (e) {
      ImagePicker = null;
    }

    if (!ImagePicker || !ImagePicker.launchImageLibraryAsync) {
      Alert.alert(
        'Rebuild Needed or Use Web Upload',
        'Gallery image upload requires a new APK build (expo-image-picker), or you can upload directly in your phone browser right now.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Open Web Upload', onPress: () => Linking.openURL(`${SERVER_URL}/portal/${c}`) },
        ]
      );
      return;
    }

    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm?.granted) {
        Alert.alert('Permission Required', 'Allow gallery access to pick a timetable image.');
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions ? ImagePicker.MediaTypeOptions.Images : ['images'],
        allowsEditing: false,
        quality: 0.85,
        base64: true,
      });

      if (result.canceled || !result.assets || !result.assets[0]) return;
      const asset = result.assets[0];
      if (!asset.base64) {
        Alert.alert('Error', 'Could not read image data. Try another JPG/PNG image.');
        return;
      }

      setTtImageUploading(true);
      const res = await fetchWithTimeout(
        `${SERVER_URL}/api/institutes/${c}/timetable/image`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(teacherSessionToken ? { 'X-Teacher-Token': teacherSessionToken } : {}),
          },
          body: JSON.stringify({
            image_base64: asset.base64,
            content_type: asset.mimeType || 'image/jpeg',
            title: ttImageTitle.trim() || 'Weekly Timetable',
            grade: ttImageGrade.trim() || 'All',
            updated_by: teacherData?.name || 'Faculty',
            replace_existing: true,
            notify_parents: true,
          }),
        },
        30000
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.detail || 'Upload failed');
      }
      await fetchTimetable(c);
      Alert.alert('Timetable Updated!', `Poster uploaded (${data.notified_count || 0} parent device(s) notified).`);
    } catch (err) {
      Alert.alert('Upload Failed', err.message || 'Unable to upload timetable image.');
    } finally {
      setTtImageUploading(false);
    }
  };

  const handleDeleteTimetableImage = (imageId) => {
    const c = (instituteCode || '').trim().toLowerCase();
    Alert.alert('Remove Timetable Image?', 'Parents will no longer see this timetable poster.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            const res = await fetchWithTimeout(
              `${SERVER_URL}/api/institutes/${c}/timetable/image/${imageId}`,
              { method: 'DELETE' },
              15000
            );
            if (res.ok) await fetchTimetable(c);
          } catch (e) {}
        },
      },
    ]);
  };

  const fetchCumulativeTests = async (studentId, code) => {
    const c = (code || instituteCode || '').trim().toLowerCase();
    try {
      const res = await fetchWithTimeout(
        `${SERVER_URL}/api/institutes/${c}/students/${studentId}/tests`,
        {},
        8000
      );
      if (res.ok) {
        const data = await res.json();
        setCumulativeTests(data);
      }
    } catch (e) {
      console.log('Error fetching cumulative tests:', e);
    }
  };

  const fetchInstituteClasses = async (code) => {
    const c = (code || instituteCode || '').trim().toLowerCase();
    if (!c) return;
    try {
      const res = await fetchWithTimeout(`${SERVER_URL}/api/institutes/${c}/classes`, {}, 8000);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) setInstituteClasses(data);
      }
    } catch (e) {
      console.log('Error fetching classes:', e);
    }
  };

  const fetchInstituteStudents = async (code) => {
    const c = (code || instituteCode || '').trim().toLowerCase();
    try {
      const res = await fetchWithTimeout(`${SERVER_URL}/api/institutes/${c}/students`, {}, 8000);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) {
          setAllStudents(data);
          if (data.length > 0 && !earlyOutStudentId) {
            setEarlyOutStudentId(data[0].student_id);
          }
        }
      }
    } catch (e) {
      console.log('Error fetching institute students:', e);
    }
  };

  const fetchTeacherTests = async (code) => {
    const c = (code || instituteCode || '').trim().toLowerCase();
    try {
      const res = await fetchWithTimeout(`${SERVER_URL}/api/institutes/${c}/tests`, {}, 8000);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) setTeacherTests(data);
      }
    } catch (e) {
      console.log('Error fetching teacher tests:', e);
    }
  };

  const fetchBatchCumulative = useCallback(async (gradeOverride = null, codeOverride = null, tokOverride = null) => {
    const c = (codeOverride || instituteCode || '').trim().toLowerCase();
    const g = (gradeOverride !== null ? gradeOverride : batchCumGrade) || 'All';
    const tok = tokOverride || teacherSessionToken || '';
    if (!c || !tok) return;
    setBatchCumLoading(true);
    try {
      const res = await fetchWithTimeout(
        `${SERVER_URL}/api/institutes/${c}/tests/cumulative-batch?grade=${encodeURIComponent(g)}`,
        { headers: { 'X-Teacher-Token': tok } },
        10000
      );
      if (res.ok) {
        const data = await res.json();
        setBatchCumData(data);
      }
    } catch (e) {
      console.log('Error fetching batch cumulative scores:', e);
    } finally {
      setBatchCumLoading(false);
    }
  }, [instituteCode, batchCumGrade, teacherSessionToken]);

  useEffect(() => {
    if (activeRole === 'teacher' && teacherTab === 'tests_mgmt' && instituteCode && teacherSessionToken) {
      fetchBatchCumulative(batchCumGrade, instituteCode, teacherSessionToken);
    }
  }, [activeRole, teacherTab, batchCumGrade, instituteCode, teacherSessionToken, fetchBatchCumulative]);

  const handleExportBatchCumulativeExcel = async () => {
    const c = (instituteCode || '').trim().toLowerCase();
    const g = batchCumGrade || 'All';
    if (!c || !teacherSessionToken) return;
    const safeBatch = g.replace(/[^a-zA-Z0-9_-]+/g, '_');
    setBatchCumExporting(true);
    try {
      await openMaskedFile(
        `${SERVER_URL}/api/institutes/${c}/tests/cumulative-batch/export?grade=${encodeURIComponent(g)}`,
        `Cumulative_Test_Scores_${safeBatch}.xlsx`,
        `${g} • Cumulative Test Scores`,
        { 'X-Teacher-Token': teacherSessionToken }
      );
    } finally {
      setBatchCumExporting(false);
    }
  };

  const fetchTeachersList = async (code, tokenOverride = null) => {
    const c = (code || instituteCode || '').trim().toLowerCase();
    const tok = tokenOverride || teacherSessionToken || '';
    try {
      const res = await fetchWithTimeout(
        `${SERVER_URL}/api/institutes/${c}/teachers`,
        tok ? { headers: { 'X-Teacher-Token': tok } } : {},
        8000
      );
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) setTeachersList(data);
      }
    } catch (e) {
      console.log('Error fetching teachers:', e);
    }
  };

  const fetchLivePunches = async (code, pageOverride = null) => {
    const c = (code || instituteCode || '').trim().toLowerCase();
    if (!c) return;
    const pg = Math.max(1, pageOverride !== null ? pageOverride : livePunchesPageRef.current);
    try {
      const res = await fetchWithTimeout(
        `${SERVER_URL}/api/institutes/${c}/recent-punches?page=${pg}&limit=25&paginated=true`,
        {},
        8000
      );
      if (res.ok) {
        const payload = await res.json();
        const items = Array.isArray(payload) ? payload : (payload?.items || []);
        const meta = (!Array.isArray(payload) && payload?.pagination)
          ? payload.pagination
          : { page: pg, total_pages: items.length >= 25 ? pg + 1 : pg, total: items.length, has_next: items.length >= 25, has_prev: pg > 1 };
        setLivePunches(deduplicatePunchesByBuffer(items));
        setLivePunchesMeta(meta);
      }
    } catch (e) {
      // silent polling error
    }
  };

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    if (activeRole === 'parent' && selectedStudent) {
      const resolvedToken = deviceToken || (await ensurePushToken());
      await Promise.all([
        fetchInstituteMeta(instituteCode),
        fetchAttendance(selectedStudent.student_id, instituteCode),
        fetchAnnouncements(instituteCode),
        fetchTimetable(instituteCode),
        fetchCumulativeTests(selectedStudent.student_id, instituteCode),
        fetchParentBilling(selectedStudent.student_id, instituteCode, phone),
        resolvedToken ? syncPushTokenToServer(resolvedToken, instituteCode, phone) : Promise.resolve(),
      ]);
    } else if (activeRole === 'teacher') {
      await Promise.all([
        fetchInstituteMeta(instituteCode),
        fetchTeacherMe(instituteCode),
        fetchInstituteStudents(instituteCode),
        fetchInstituteClasses(instituteCode),
        fetchTeachersList(instituteCode),
        fetchLivePunches(instituteCode),
        fetchAnnouncements(instituteCode),
        fetchTimetable(instituteCode),
        fetchTeacherTests(instituteCode),
      ]);
    }
    setRefreshing(false);
  }, [activeRole, selectedStudent, instituteCode, phone, deviceToken, ensurePushToken, syncPushTokenToServer]);

  // Test sound function
  const handleTestSound = async () => {
    try {
      Vibration.vibrate([0, 500, 200, 500, 200, 500]);
      await Notifications.scheduleNotificationAsync({
        content: {
          title: 'Loud Attendance Alert Test',
          body: 'Attendance alert chime, heads-up banner, and vibration are active!',
          sound: 'default',
          channelId: 'attendance-alerts',
          priority: Notifications.AndroidNotificationPriority.MAX,
          data: { isLocalSystemTest: true },
        },
        trigger: null,
      });
      Alert.alert('Alert Triggered', 'High-priority chime and vibration tested successfully!');
    } catch (err) {
      console.log('Sound test error:', err);
    }
  };

  // --- TEACHER ACTIONS ---
  const resetStudentForm = () => {
    setEditingStudentId(null);
    setStIdInput('');
    setStNameInput('');
    setStGradeInput('');
    setStParentNameInput('');
    setStParentPhoneInput('');
    setShowStudentForm(false);
  };

  const handleStartEditStudent = (st) => {
    setEditingStudentId(st.student_id);
    setStIdInput(st.student_id || '');
    setStNameInput(st.name || '');
    setStGradeInput(st.grade || '');
    setStParentNameInput(st.parent_name || '');
    setStParentPhoneInput(st.parent_phone || '');
    setShowStudentForm(true);
    setTimeout(() => {
      studentsScrollRef.current?.scrollTo({ y: 0, animated: true });
    }, 100);
  };

  const handleSaveStudent = async () => {
    if (!stIdInput.trim() || !stNameInput.trim() || !stParentPhoneInput.trim() || !stGradeInput.trim()) {
      Alert.alert('Required', 'Biometric ID, Student Name, Class / Batch, and Parent Mobile are all required.');
      return;
    }

    setStudentSubmitting(true);
    try {
      const c = instituteCode.trim().toLowerCase();
      const res = await fetchWithTimeout(
        `${SERVER_URL}/api/institutes/${c}/students`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            student_id: stIdInput.trim(),
            name: stNameInput.trim(),
            grade: stGradeInput.trim() || undefined,
            parent_name: stParentNameInput.trim() || undefined,
            parent_phone: stParentPhoneInput.trim(),
          }),
        },
        10000
      );

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || 'Failed to save student.');
      }

      Alert.alert(
        editingStudentId ? 'Student Updated' : 'Student Enrolled',
        `${stNameInput.trim()} (#${stIdInput.trim()}) saved successfully.`
      );
      resetStudentForm();
      fetchInstituteStudents(c);
      fetchInstituteClasses(c);
    } catch (e) {
      Alert.alert('Error', e.message || 'Failed to save student.');
    } finally {
      setStudentSubmitting(false);
    }
  };

  const handleDeleteStudent = (studentId, studentName) => {
    Alert.alert(
      'Delete Student',
      `Permanently delete ${studentName} (#${studentId}) and all their attendance records?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            const snapshot = allStudents;
            setAllStudents((prev) => prev.filter((s) => String(s.student_id) !== String(studentId)));
            try {
              const c = instituteCode.trim().toLowerCase();
              const res = await fetchWithTimeout(
                `${SERVER_URL}/api/institutes/${c}/students/${encodeURIComponent(studentId)}`,
                { method: 'DELETE' },
                8000
              );
              if (!res.ok) throw new Error('Failed to delete student.');
              fetchInstituteStudents(c);
            } catch (e) {
              setAllStudents(snapshot);
              Alert.alert('Error', e.message || 'Failed to delete student — restored.');
            }
          },
        },
      ]
    );
  };

  const handleOpenStudentGrowth = async (st) => {
    setCumModalStudent(st);
    setCumModalData(null);
    setCumModalVisible(true);
    setCumModalLoading(true);
    try {
      const c = instituteCode.trim().toLowerCase();
      const res = await fetchWithTimeout(
        `${SERVER_URL}/api/institutes/${c}/students/${encodeURIComponent(st.student_id)}/tests`,
        {},
        8000
      );
      if (res.ok) {
        const data = await res.json();
        setCumModalData(data);
      }
    } catch (e) {
      console.log('Error fetching student cumulative growth:', e);
    } finally {
      setCumModalLoading(false);
    }
  };

  const readUriAsBase64 = async (uri) => {
    if (!uri) return '';
    if (uri.startsWith('data:') && uri.includes(';base64,')) {
      return uri.split(';base64,', 2)[1] || '';
    }
    try {
      const FileSystem = require('expo-file-system');
      if (FileSystem?.readAsStringAsync) {
        return await FileSystem.readAsStringAsync(uri, {
          encoding: (FileSystem.EncodingType && FileSystem.EncodingType.Base64) || 'base64',
        });
      }
      if (FileSystem?.File) {
        const f = new FileSystem.File(uri);
        if (typeof f.base64 === 'function') return await f.base64();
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
    return typeof btoa === 'function' ? btoa(bin) : Buffer.from(bin, 'binary').toString('base64');
  };

  const pickGalleryImageBase64 = async (purposeLabel = 'file') => {
    const c = instituteCode.trim().toLowerCase();
    let ImagePicker;
    try {
      ImagePicker = require('expo-image-picker');
    } catch (e) {
      ImagePicker = null;
    }
    if (!ImagePicker || !ImagePicker.launchImageLibraryAsync) {
      Alert.alert(
        'Use Web Portal Upload',
        `Upload for ${purposeLabel} can be done from the Institute Web Portal (supports PDF & images).`,
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Open Web Portal', onPress: () => Linking.openURL(`${SERVER_URL}/portal/${c}`) },
        ]
      );
      return null;
    }
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm?.granted) {
      Alert.alert('Permission Required', `Allow gallery access to pick ${purposeLabel}.`);
      return null;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions ? ImagePicker.MediaTypeOptions.Images : ['images'],
      allowsEditing: false,
      quality: 0.6,
      base64: true,
    });
    if (result.canceled || !result.assets || !result.assets[0]) return null;
    const asset = result.assets[0];
    const b64 = asset.base64 || (await readUriAsBase64(asset.uri));
    if (!b64) {
      Alert.alert('Error', 'Could not read selected image data.');
      return null;
    }
    const approxBytes = Math.floor((b64.length * 3) / 4);
    if (approxBytes > 8 * 1024 * 1024) {
      Alert.alert('File Too Large', 'Please pick a file under 8 MB.');
      return null;
    }
    return {
      base64: b64,
      rawBytes: approxBytes,
      mimeType: asset.mimeType || 'image/jpeg',
      fileName: asset.fileName || `${purposeLabel.replace(/\s+/g, '_').toLowerCase()}.jpg`,
    };
  };

  const pickPdfOrDocumentBase64 = async (purposeLabel = 'file') => {
    let DocumentPicker;
    try {
      DocumentPicker = require('expo-document-picker');
    } catch (e) {
      DocumentPicker = null;
    }
    if (!DocumentPicker || !DocumentPicker.getDocumentAsync) {
      return await pickGalleryImageBase64(purposeLabel);
    }
    try {
      const res = await DocumentPicker.getDocumentAsync({
        type: '*/*',
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (res?.canceled) return null;
      const asset = Array.isArray(res?.assets) && res.assets[0] ? res.assets[0] : (res?.uri ? res : null);
      if (!asset) return null;
      if (asset.size && asset.size > 8 * 1024 * 1024) {
        Alert.alert('File Too Large', 'PDF or image must be under 8 MB before server compression.');
        return null;
      }
      const b64 = asset.base64 || (await readUriAsBase64(asset.uri));
      if (!b64) {
        Alert.alert('Error', 'Could not read selected file bytes.');
        return null;
      }
      const approxBytes = asset.size || Math.floor((b64.length * 3) / 4);
      const name = asset.name || `${purposeLabel.replace(/\s+/g, '_').toLowerCase()}.pdf`;
      const mime = asset.mimeType || (name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg');
      return {
        base64: b64,
        rawBytes: approxBytes,
        mimeType: mime,
        fileName: name,
      };
    } catch (err) {
      Alert.alert(
        'PDF Picker Unavailable',
        'Could not open document picker on this binary. You can pick an image from Gallery or open the Web Portal.',
        [
          { text: 'Gallery Photo', onPress: () => {} },
          { text: 'Open Web Portal', onPress: () => Linking.openURL(`${SERVER_URL}/portal/${instituteCode.trim().toLowerCase()}`) },
        ]
      );
      return null;
    }
  };

  const pickMediaFileBase64 = async (purposeLabel = 'file', allowPdf = true) => {
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      return await new Promise((resolve) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = allowPdf ? '.pdf,application/pdf,image/*' : 'image/*';
        input.onchange = () => {
          const f = input.files && input.files[0];
          if (!f) return resolve(null);
          if (f.size > 8 * 1024 * 1024) {
            Alert.alert('File Too Large', 'File must be under 8 MB.');
            return resolve(null);
          }
          const reader = new FileReader();
          reader.onload = () => {
            const dataUrl = String(reader.result || '');
            const b64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
            resolve({
              base64: b64,
              rawBytes: f.size,
              mimeType: f.type || (f.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg'),
              fileName: f.name,
            });
          };
          reader.onerror = () => resolve(null);
          reader.readAsDataURL(f);
        };
        input.click();
      });
    }

    if (!allowPdf) {
      return await pickGalleryImageBase64(purposeLabel);
    }

    return await new Promise((resolve) => {
      Alert.alert(
        `Upload ${purposeLabel}`,
        'PDF files and photos are automatically compressed on upload to save storage & mobile data.',
        [
          { text: 'PDF / Document', onPress: async () => resolve(await pickPdfOrDocumentBase64(purposeLabel)) },
          { text: 'Gallery Image', onPress: async () => resolve(await pickGalleryImageBase64(purposeLabel)) },
          { text: 'Cancel', style: 'cancel', onPress: () => resolve(null) },
        ]
      );
    });
  };

  const resetTeacherForm = () => {
    setEditingTeacherId(null);
    setTeacherNameInput('');
    setTeacherPhoneInput('');
    setTeacherSubjectInput('');
    setTeacherBiometricIdInput('');
    setTeacherAddressInput('');
    setTeacherAddressDoc(null);
    setTeacherBasicInput('0');
    setTeacherHraInput('0');
    setTeacherAllowInput('0');
    setTeacherTdsInput('0');
    setTeacherOtherDedInput('0');
    setTeacherCanBilling(false);
    setTeacherCanEnquiries(false);
    setTeacherCanExpenses(false);
  };

  const startEditTeacher = (t) => {
    setEditingTeacherId(t.id);
    setTeacherNameInput(t.name || '');
    setTeacherPhoneInput(t.phone || '');
    setTeacherSubjectInput(t.subject || '');
    setTeacherBiometricIdInput(t.biometric_id || '');
    setTeacherAddressInput(t.address || '');
    setTeacherAddressDoc(null);
    setTeacherBasicInput(String(t.basic_salary || 0));
    setTeacherHraInput(String(t.hra || 0));
    setTeacherAllowInput(String(t.other_allowances || 0));
    setTeacherTdsInput(String(t.tds_deduction || 0));
    setTeacherOtherDedInput(String(t.other_deductions || 0));
    setTeacherCanBilling(!!t.can_access_billing);
    setTeacherCanEnquiries(!!t.can_access_enquiries);
    setTeacherCanExpenses(!!t.can_access_expenses);
  };

  const handleSaveTeacher = async () => {
    if (!teacherData?.is_payroll_admin) {
      Alert.alert('Restricted', 'Only the Super Admin-assigned Payroll Admin can add or edit faculty.');
      return;
    }
    if (!teacherNameInput.trim() || !teacherPhoneInput.trim()) {
      Alert.alert('Required', 'Teacher Full Name and Mobile Number are required.');
      return;
    }

    setTeacherSubmitting(true);
    try {
      const c = instituteCode.trim().toLowerCase();
      const url = editingTeacherId
        ? `${SERVER_URL}/api/institutes/${c}/teachers/${editingTeacherId}`
        : `${SERVER_URL}/api/institutes/${c}/teachers`;
      const payload = {
        name: teacherNameInput.trim(),
        phone: teacherPhoneInput.trim(),
        subject: teacherSubjectInput.trim() || undefined,
        biometric_id: teacherBiometricIdInput.trim() || undefined,
        address: teacherAddressInput.trim() || undefined,
        basic_salary: parseFloat(teacherBasicInput || '0') || 0,
        hra: parseFloat(teacherHraInput || '0') || 0,
        other_allowances: parseFloat(teacherAllowInput || '0') || 0,
        tds_deduction: parseFloat(teacherTdsInput || '0') || 0,
        other_deductions: parseFloat(teacherOtherDedInput || '0') || 0,
        can_access_billing: !!teacherCanBilling,
        can_access_enquiries: !!teacherCanEnquiries,
        can_access_expenses: !!teacherCanExpenses,
        ...(teacherAddressDoc ? {
          address_doc_base64: teacherAddressDoc.base64,
          address_doc_mime: teacherAddressDoc.mimeType,
          address_doc_name: teacherAddressDoc.fileName,
        } : {}),
      };
      const res = await fetchWithTimeout(
        url,
        {
          method: editingTeacherId ? 'PUT' : 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Teacher-Token': teacherSessionToken || '',
          },
          body: JSON.stringify(payload),
        },
        15000
      );
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || 'Failed to save faculty member.');
      }
      const actionMsg = editingTeacherId ? 'Faculty Updated' : 'Faculty Added';
      Alert.alert(actionMsg, `${teacherNameInput.trim()} profile and salary structure saved.`);
      resetTeacherForm();
      fetchTeachersList(c);
    } catch (e) {
      Alert.alert('Error', e.message || 'Failed to save faculty member.');
    } finally {
      setTeacherSubmitting(false);
    }
  };

  const handleDeleteTeacher = (teacher) => {
    Alert.alert(
      'Remove Faculty Member',
      `Remove ${teacher.name} (${teacher.phone}) from faculty list?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              const c = instituteCode.trim().toLowerCase();
              const res = await fetchWithTimeout(
                `${SERVER_URL}/api/institutes/${c}/teachers/${teacher.id}`,
                {
                  method: 'DELETE',
                  headers: { 'X-Teacher-Token': teacherSessionToken || '' },
                },
                8000
              );
              if (!res.ok) {
                const err = await res.json().catch(() => ({}));
                throw new Error(err.detail || 'Failed to remove faculty member.');
              }
              fetchTeachersList(c);
            } catch (e) {
              Alert.alert('Error', e.message || 'Failed to remove faculty member.');
            }
          },
        },
      ]
    );
  };

  const handleEarlyOutSubmit = async () => {
    if (!earlyOutStudentId) {
      Alert.alert('Required', 'Please select a student.');
      return;
    }
    if (!earlyOutReason.trim()) {
      Alert.alert('Required', 'Please provide an early exit reason.');
      return;
    }

    setEarlyOutSubmitting(true);
    try {
      const c = instituteCode.trim().toLowerCase();
      const res = await fetchWithTimeout(
        `${SERVER_URL}/api/institutes/${c}/early-exit`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            student_id: earlyOutStudentId,
            reason: earlyOutReason.trim(),
            notes: earlyOutNotes.trim() || undefined,
            device_name: teacherData?.name ? `Teacher: ${teacherData.name}` : 'Teacher Portal',
          }),
        },
        10000
      );

      if (!res.ok) throw new Error('Failed to record early exit.');
      Alert.alert(
        'Early Exit Recorded',
        `Early exit marked for student #${earlyOutStudentId}. Push notification delivered to parent instantly!`
      );
      setEarlyOutNotes('');
    } catch (e) {
      Alert.alert('Error', e.message || 'Failed to submit early exit.');
    } finally {
      setEarlyOutSubmitting(false);
    }
  };

  const handleAnnouncementSubmit = async () => {
    if (!annTitle.trim() || !annBatchGrade.trim() || !annDesc.trim()) {
      Alert.alert('Required', 'Please enter Title, select Target Class / Batch, and enter Description.');
      return;
    }

    setAnnSubmitting(true);
    try {
      const c = instituteCode.trim().toLowerCase();
      const res = await fetchWithTimeout(
        `${SERVER_URL}/api/institutes/${c}/announcements`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: annTitle.trim(),
            category: annCategory,
            description: annDesc.trim(),
            effective_date: annDate.trim() || undefined,
            batch_grade: annBatchGrade.trim(),
            created_by: teacherData?.name || 'Faculty',
          }),
        },
        10000
      );

      if (!res.ok) throw new Error('Failed to post announcement.');
      const data = await res.json();
      Alert.alert(
        'Notice Broadcasted',
        `Notice posted and push notification sent to ${data.notified_count || 'all'} registered parent devices!`
      );
      setAnnTitle('');
      setAnnDesc('');
      setAnnDate('');
      setAnnBatchGrade('');
      fetchAnnouncements(c);
    } catch (e) {
      Alert.alert('Error', e.message || 'Failed to post announcement.');
    } finally {
      setAnnSubmitting(false);
    }
  };

  const handleDeleteAnnouncement = async (annId) => {
    Alert.alert('Confirm Delete', 'Delete this notice?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            const c = instituteCode.trim().toLowerCase();
            await fetch(`${SERVER_URL}/api/institutes/${c}/announcements/${annId}`, { method: 'DELETE' });
            fetchAnnouncements(c);
          } catch (e) {}
        },
      },
    ]);
  };

  const handleTimetableSubmit = async () => {
    if (!ttSubject.trim() || !ttTimeSlot.trim() || !ttBatchGrade.trim()) {
      Alert.alert('Required', 'Please enter Subject, Time Slot, and select Class / Batch.');
      return;
    }

    setTtSubmitting(true);
    try {
      const c = instituteCode.trim().toLowerCase();
      const res = await fetchWithTimeout(
        `${SERVER_URL}/api/institutes/${c}/timetable`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            day: ttDay,
            subject: ttSubject.trim(),
            time_slot: ttTimeSlot.trim(),
            teacher: ttTeacher.trim() || (teacherData?.name || undefined),
            room: ttRoom.trim() || undefined,
            grade: ttBatchGrade.trim() || 'All',
          }),
        },
        10000
      );

      if (!res.ok) throw new Error('Failed to add timetable slot.');
      Alert.alert('Slot Added', `Class schedule added for ${ttDay}!`);
      setTtSubject('');
      setTtTimeSlot('');
      setTtRoom('');
      setTtBatchGrade('');
      fetchTimetable(c);
    } catch (e) {
      Alert.alert('Error', e.message || 'Failed to add timetable slot.');
    } finally {
      setTtSubmitting(false);
    }
  };

  const handleDeleteTimetableSlot = async (slotId) => {
    Alert.alert('Confirm Delete', 'Delete this timetable slot?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            const c = instituteCode.trim().toLowerCase();
            await fetch(`${SERVER_URL}/api/institutes/${c}/timetable/${slotId}`, { method: 'DELETE' });
            fetchTimetable(c);
          } catch (e) {}
        },
      },
    ]);
  };

  const uploadTestDocBase64 = async (testId, docType, docObj) => {
    const c = instituteCode.trim().toLowerCase();
    const safeAsciiName = String(docObj.fileName || `${docType}.pdf`)
      .replace(/[^\x20-\x7E]+/g, '_')
      .replace(/["\\]+/g, '_')
      .trim() || `${docType}.pdf`;
    const res = await fetchWithTimeout(
      `${SERVER_URL}/api/institutes/${c}/tests/${testId}/documents/${docType}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          file_base64: docObj.base64,
          content_type: docObj.mimeType,
          filename: safeAsciiName,
          uploaded_by: teacherData?.name || 'Faculty',
        }),
      },
      25000
    );
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || `Failed to upload ${docType.replace('_', ' ')}`);
    }
    return await res.json().catch(() => ({}));
  };

  const handleUploadDocForExistingTest = async (testId, docType) => {
    const picked = await pickMediaFileBase64(docType === 'question_paper' ? 'Question Paper' : 'Answer Sheet', true);
    if (!picked) return;
    const key = `${testId}:${docType}`;
    setUploadingTestDocKey(key);
    try {
      const resp = await uploadTestDocBase64(testId, docType, picked);
      await fetchTeacherTests(instituteCode.trim().toLowerCase());
      const origKb = picked.rawBytes ? Math.max(1, Math.round(picked.rawBytes / 1024)) : null;
      const storedKb = resp?.stored_bytes ? Math.max(1, Math.round(resp.stored_bytes / 1024)) : null;
      const pctSaved = origKb && storedKb && origKb > storedKb ? Math.round(((origKb - storedKb) / origKb) * 100) : 0;
      const sizeMsg = storedKb
        ? pctSaved > 0
          ? ` (Compressed ${pctSaved}% → ${storedKb} KB)`
          : ` (Stored compactly: ${storedKb} KB)`
        : '';
      Alert.alert('Uploaded', `${docType === 'question_paper' ? 'Question Paper' : 'Answer Sheet'} saved${sizeMsg}.`);
    } catch (e) {
      Alert.alert('Upload Failed', e.message || 'Failed to upload document.');
    } finally {
      setUploadingTestDocKey('');
    }
  };

  const handleCreateTest = async () => {
    if (!newTestName.trim() || !newTestSubject.trim() || !newTestGrade.trim()) {
      Alert.alert('Required', 'Please enter Test Name, Subject, and select Class / Batch.');
      return;
    }

    setTestSubmitting(true);
    try {
      const c = instituteCode.trim().toLowerCase();
      const res = await fetchWithTimeout(
        `${SERVER_URL}/api/institutes/${c}/tests`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: newTestName.trim(),
            subject: newTestSubject.trim(),
            max_marks: parseInt(newTestMaxMarks, 10) || 100,
            test_date: newTestDate.trim() || undefined,
            grade: newTestGrade.trim() || 'All',
          }),
        },
        10000
      );

      if (!res.ok) throw new Error('Failed to create test.');
      const created = await res.json().catch(() => ({}));
      if (created?.test_id && newTestQpDoc) {
        await uploadTestDocBase64(created.test_id, 'question_paper', newTestQpDoc);
      }
      if (created?.test_id && newTestAsDoc) {
        await uploadTestDocBase64(created.test_id, 'answer_sheet', newTestAsDoc);
      }
      Alert.alert('Test Created', 'New test created! You can now grade students.');
      setNewTestName('');
      setNewTestSubject('');
      setNewTestDate('');
      setNewTestGrade('');
      setNewTestQpDoc(null);
      setNewTestAsDoc(null);
      fetchTeacherTests(c);
    } catch (e) {
      Alert.alert('Error', e.message || 'Failed to create test.');
    } finally {
      setTestSubmitting(false);
    }
  };

  const handleOpenEditTest = (test) => {
    setEditingTest(test);
    setEditTestName(test.name || '');
    setEditTestSubject(test.subject || '');
    setEditTestMaxMarks(String(test.max_marks || 100));
    setEditTestDate(test.test_date || '');
    setEditTestGrade(test.grade || 'All');
  };

  const handleUpdateTest = async () => {
    if (!editingTest) return;
    if (!editTestName.trim() || !editTestSubject.trim() || !editTestGrade.trim()) {
      Alert.alert('Required', 'Please enter Test Name, Subject, and select Class / Batch.');
      return;
    }
    const parsedMax = parseInt(editTestMaxMarks, 10);
    if (!parsedMax || parsedMax <= 0) {
      Alert.alert('Invalid Marks', 'Max Marks must be a positive number.');
      return;
    }

    setEditTestSubmitting(true);
    try {
      const c = instituteCode.trim().toLowerCase();
      const res = await fetchWithTimeout(
        `${SERVER_URL}/api/institutes/${c}/tests/${editingTest.id}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: editTestName.trim(),
            subject: editTestSubject.trim(),
            max_marks: parsedMax,
            test_date: editTestDate.trim() || undefined,
            grade: editTestGrade.trim() || 'All',
          }),
        },
        10000
      );

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || 'Failed to update test.');
      }

      Alert.alert('Test Updated', 'Test details saved successfully.');
      setEditingTest(null);
      fetchTeacherTests(c);
    } catch (e) {
      Alert.alert('Error', e.message || 'Failed to update test.');
    } finally {
      setEditTestSubmitting(false);
    }
  };

  const handleDeleteTest = (test) => {
    Alert.alert(
      'Delete Test',
      `Permanently delete "${test.name}" and all student scores recorded under it?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              const c = instituteCode.trim().toLowerCase();
              const res = await fetchWithTimeout(
                `${SERVER_URL}/api/institutes/${c}/tests/${test.id}`,
                { method: 'DELETE' },
                8000
              );
              if (!res.ok) throw new Error('Failed to delete test.');
              if (selectedTestForGrading?.id === test.id) {
                setSelectedTestForGrading(null);
              }
              fetchTeacherTests(c);
            } catch (e) {
              Alert.alert('Error', e.message || 'Failed to delete test.');
            }
          },
        },
      ]
    );
  };

  const handleSelectTestForGrading = async (test) => {
    setSelectedTestForGrading(test);
    setGradeStudentSearch('');
    setSavedTestScoresMap({});
    try {
      const c = instituteCode.trim().toLowerCase();
      const res = await fetchWithTimeout(`${SERVER_URL}/api/institutes/${c}/tests/${test.id}/scores`, {}, 8000);
      if (res.ok) {
        const data = await res.json();
        const grades = {};
        const remarks = {};
        const saved = {};
        if (Array.isArray(data.scores)) {
          data.scores.forEach((s) => {
            grades[s.student_id] = s.marks_obtained.toString();
            saved[s.student_id] = true;
            if (s.remarks) remarks[s.student_id] = s.remarks;
          });
        }
        setTestGradesMap(grades);
        setTestRemarksMap(remarks);
        setSavedTestScoresMap(saved);
      }
    } catch (e) {
      console.log('Error fetching test scores for grading:', e);
    }
  };

  const handleDeleteStudentScore = (student) => {
    if (!selectedTestForGrading) return;
    Alert.alert(
      'Delete Student Score',
      `Remove saved score for ${student.name} (#${student.student_id}) from "${selectedTestForGrading.name}"?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              const c = instituteCode.trim().toLowerCase();
              const res = await fetchWithTimeout(
                `${SERVER_URL}/api/institutes/${c}/tests/${selectedTestForGrading.id}/scores/${encodeURIComponent(student.student_id)}`,
                { method: 'DELETE' },
                8000
              );
              if (!res.ok) throw new Error('Failed to delete score.');
              setTestGradesMap((prev) => {
                const next = { ...prev };
                delete next[student.student_id];
                return next;
              });
              setTestRemarksMap((prev) => {
                const next = { ...prev };
                delete next[student.student_id];
                return next;
              });
              setSavedTestScoresMap((prev) => {
                const next = { ...prev };
                delete next[student.student_id];
                return next;
              });
              fetchTeacherTests(c);
            } catch (e) {
              Alert.alert('Error', e.message || 'Failed to delete score.');
            }
          },
        },
      ]
    );
  };

  const handlePublishTestScores = async () => {
    if (!selectedTestForGrading) return;

    const scoresList = [];
    allStudents.forEach((student) => {
      const markStr = testGradesMap[student.student_id];
      if (markStr !== undefined && markStr !== '') {
        scoresList.push({
          student_id: student.student_id,
          marks_obtained: parseInt(markStr, 10) || 0,
          remarks: testRemarksMap[student.student_id] || undefined,
        });
      }
    });

    if (scoresList.length === 0) {
      Alert.alert('No Marks Entered', 'Please enter marks for at least one student.');
      return;
    }

    setTestSubmitting(true);
    try {
      const c = instituteCode.trim().toLowerCase();
      const res = await fetchWithTimeout(
        `${SERVER_URL}/api/institutes/${c}/tests/${selectedTestForGrading.id}/scores`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scores: scoresList }),
        },
        12000
      );

      if (!res.ok) throw new Error('Failed to publish scores.');
      const data = await res.json();
      Alert.alert(
        'Results Published!',
        `Saved scores for ${data.saved_scores} students and sent push notifications to ${data.notified_parents} parents!`
      );
      setSelectedTestForGrading(null);
      fetchTeacherTests(c);
    } catch (e) {
      Alert.alert('Error', e.message || 'Failed to submit test scores.');
    } finally {
      setTestSubmitting(false);
    }
  };

  // --- RENDER HELPERS ---
  const todayLatest = (() => {
    if (!attendanceLogs || attendanceLogs.length === 0) return null;
    const latest = attendanceLogs[0];
    const punchDate = new Date(latest.punch_time);
    const today = new Date();
    if (
      punchDate.getDate() === today.getDate() &&
      punchDate.getMonth() === today.getMonth() &&
      punchDate.getFullYear() === today.getFullYear()
    ) {
      return latest;
    }
    return null;
  })();

  const getDateHeader = (item, index) => {
    if (!item?.punch_time) return null;
    const d = new Date(item.punch_time);
    if (isNaN(d.getTime())) return null;

    const prevItem = index > 0 ? attendanceLogs[index - 1] : null;
    const prevD = prevItem?.punch_time ? new Date(prevItem.punch_time) : null;
    const currentKey = d.toDateString();
    const prevKey = prevD ? prevD.toDateString() : null;

    if (currentKey === prevKey) return null;

    const todayStr = new Date().toDateString();
    const yesterdayDate = new Date();
    yesterdayDate.setDate(yesterdayDate.getDate() - 1);
    const yesterdayStr = yesterdayDate.toDateString();

    let title = d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
    if (currentKey === todayStr) title = 'Today • ' + title;
    else if (currentKey === yesterdayStr) title = 'Yesterday • ' + title;

    return (
      <View style={styles.dateHeaderContainer}>
        <CalendarBadgeIcon size={14} color="#4338CA" />
        <Text style={styles.dateHeaderText}>{title}</Text>
      </View>
    );
  };

  const renderAttendanceItem = ({ item, index }) => {
    if (!item) return null;
    const isEntry = item.punch_type === 'ENTRY';
    let timeStr = '--:--';
    try {
      if (item.punch_time) {
        const dateObj = new Date(item.punch_time);
        if (!isNaN(dateObj.getTime())) {
          timeStr = dateObj.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
        }
      }
    } catch (e) {}

    return (
      <View>
        {getDateHeader(item, index)}
        <TouchableOpacity
          activeOpacity={0.82}
          onPress={() => setDetailSheetPunch(item)}
          style={[styles.logCard, item.is_early_exit && styles.earlyExitCard]}
        >
          <PunchDirectionIcon isEntry={isEntry} size={22} />
          <View style={styles.logInfo}>
            <View style={styles.logRow}>
              <Text style={styles.logTime}>{timeStr}</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                {item.is_early_exit && (
                  <View style={[styles.badgeEarlyExit, { flexDirection: 'row', alignItems: 'center' }]}>
                    <DepartureShieldIcon size={11} color="#DC2626" />
                    <Text style={[styles.badgeTextEarlyExit, { marginLeft: 4 }]}>EARLY EXIT</Text>
                  </View>
                )}
                <View style={[styles.badge, isEntry ? styles.badgeEntry : styles.badgeExit]}>
                  <Text style={[styles.badgeText, isEntry ? styles.badgeTextEntry : styles.badgeTextExit]}>
                    {item.punch_type}
                  </Text>
                </View>
              </View>
            </View>

            {item.is_early_exit && item.reason && (
              <View style={styles.earlyReasonBox}>
                <Text style={styles.earlyReasonLabel}>Reason: </Text>
                <Text style={styles.earlyReasonText}>{item.reason}</Text>
              </View>
            )}

            <View style={styles.logSubRow}>
              <ScannerTargetIcon size={12} color="#64748B" />
              <Text style={styles.deviceLabel}>{item.device_name || 'Biometric Gate'} • Tap for details ›</Text>
            </View>
          </View>
        </TouchableOpacity>
      </View>
    );
  };

  if (isRestoringSession) {
    return (
      <SafeAreaView style={[styles.safeArea, { justifyContent: 'center', alignItems: 'center', backgroundColor: '#312E81' }]}>
        <StatusBar barStyle="light-content" backgroundColor="#312E81" translucent={false} />
        <ActivityIndicator size="large" color="#FFFFFF" />
        <Text style={{ marginTop: 14, color: '#E0E7FF', fontSize: 15, fontWeight: '600' }}>
          Restoring Attendance Session...
        </Text>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="light-content" backgroundColor="#4338CA" translucent={false} />

      {!isLoggedIn ? (
        /* ================= 1. CLEAN UNIFIED LOGIN SCREEN ================= */
        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <ScrollView
            contentContainerStyle={{ flexGrow: 1, paddingBottom: keyboardVisible ? 260 : 40 }}
            keyboardShouldPersistTaps="handled"
          >
          <View style={styles.loginWrapper}>
            <AnimatedEntrance delay={30} distance={16}>
              <View style={styles.heroSection}>
                <BiometricRadarBeacon size={84}>
                  <View style={[styles.logoCircle, { marginBottom: 0 }]}>
                    <AcademyEmblem size={44} color="#FFFFFF" />
                  </View>
                </BiometricRadarBeacon>
                <Text style={styles.heroTitle}>Student Attendance Tracker</Text>
                <TouchableOpacity onPress={() => Linking.openURL('https://www.tiastech.in')} activeOpacity={0.8}>
                  <Text style={styles.heroSubtitle}>
                    Designed and Developed by <Text style={{ fontWeight: '800', textDecorationLine: 'underline', color: '#FFFFFF' }}>TIAS</Text>
                  </Text>
                </TouchableOpacity>
              </View>
            </AnimatedEntrance>

            <AnimatedEntrance delay={140} distance={18}>
              <View style={styles.loginCard}>
              <Text style={styles.cardHeader}>Institute Portal Login</Text>
              <Text style={styles.cardSubHeader}>Sign in as Teacher or Parent</Text>

              {otpChallenge ? (
                <View style={{ marginTop: 16 }}>
                  <View
                    style={{
                      backgroundColor: otpChallenge.device_mismatch ? '#FEF2F2' : '#FFFBEB',
                      borderColor: otpChallenge.device_mismatch ? '#FCA5A5' : '#FCD34D',
                      borderWidth: 1,
                      borderRadius: 14,
                      padding: 12,
                      marginBottom: 14,
                    }}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 4 }}>
                      <ShieldLockIcon size={16} color={otpChallenge.device_mismatch ? '#DC2626' : '#D97706'} />
                      <Text
                        style={{
                          marginLeft: 6,
                          fontSize: 13,
                          fontWeight: '800',
                          color: otpChallenge.device_mismatch ? '#991B1B' : '#92400E',
                        }}
                      >
                        {otpChallenge.device_mismatch
                          ? 'New Device Lock Triggered'
                          : `Payroll Admin Verification • ${otpChallenge.teacher_name || 'Authorized Teacher'}`}
                      </Text>
                    </View>
                    <Text style={{ fontSize: 12, color: '#334155', lineHeight: 17 }}>
                      {otpChallenge.delivery_hint}
                    </Text>
                  </View>

                  <View style={styles.inputContainer}>
                    <Text style={styles.fieldLabel}>6-DIGIT OTP / AUTHENTICATOR / PIN</Text>
                    <TextInput
                      style={[
                        styles.textInputFull,
                        {
                          textAlign: 'center',
                          letterSpacing: 4,
                          fontSize: 18,
                          fontWeight: '800',
                        },
                      ]}
                      placeholder="OTP / PIN"
                      placeholderTextColor="#94A3B8"
                      keyboardType="default"
                      autoCapitalize="none"
                      autoCorrect={false}
                      maxLength={32}
                      value={otpInput}
                      onChangeText={setOtpInput}
                    />
                  </View>

                  <TouchableOpacity
                    style={[styles.signInButton, { backgroundColor: '#D97706' }]}
                    onPress={handleVerifyOtp}
                    disabled={loading}
                    activeOpacity={0.85}
                  >
                    {loading ? (
                      <ActivityIndicator color="#FFFFFF" />
                    ) : (
                      <Text style={styles.signInButtonText}>Verify OTP & Bind This Device</Text>
                    )}
                  </TouchableOpacity>

                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 12 }}>
                    <TouchableOpacity onPress={handleLogin} disabled={loading}>
                      <Text style={{ fontSize: 12, fontWeight: '700', color: '#4F46E5' }}>
                        Resend Push OTP
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => {
                        Vibration.cancel();
    setEarlyExitAlarm(null);
    setOtpChallenge(null);
                        setOtpInput('');
                      }}
                    >
                      <Text style={{ fontSize: 12, fontWeight: '700', color: '#64748B' }}>
                        Change Phone
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ) : (
                <>
                  {/* Institute Code Input */}
                  <View style={[styles.inputContainer, { marginTop: 16 }]}>
                    <Text style={styles.fieldLabel}>INSTITUTE CODE</Text>
                    <TextInput
                      style={[styles.textInputFull, { textTransform: 'lowercase', fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace' }]}
                      placeholder="e.g. prepx, apex"
                      placeholderTextColor="#94A3B8"
                      autoCapitalize="none"
                      value={instituteCode}
                      onChangeText={setInstituteCode}
                    />
                  </View>

                  {/* Mobile Number Input */}
                  <View style={styles.inputContainer}>
                    <Text style={styles.fieldLabel}>MOBILE NUMBER</Text>
                    <View style={styles.phoneInputRow}>
                      <View style={styles.countryPill}>
                        <Text style={styles.countryPillText}>+91</Text>
                      </View>
                      <TextInput
                        style={styles.textInput}
                        placeholder="9876543210"
                        placeholderTextColor="#94A3B8"
                        keyboardType="phone-pad"
                        maxLength={10}
                        value={phone}
                        onChangeText={setPhone}
                      />
                    </View>
                  </View>

                  <TouchableOpacity
                    style={styles.signInButton}
                    onPress={handleLogin}
                    disabled={loading}
                    activeOpacity={0.85}
                  >
                    {loading ? (
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                        <ActivityIndicator color="#FFFFFF" />
                        {loginSlowHint && (
                          <Text style={[styles.signInButtonText, { fontSize: 13 }]}>
                            Waking up server...
                          </Text>
                        )}
                      </View>
                    ) : (
                      <Text style={styles.signInButtonText}>Enter Institute Portal</Text>
                    )}
                  </TouchableOpacity>
                </>
              )}

              {/* Clean Single Privacy Policy Link */}
              <TouchableOpacity
                style={styles.privacyLinkContainer}
                onPress={() => Linking.openURL(`${SERVER_URL}/privacy-policy`)}
                activeOpacity={0.7}
              >
                <Text style={styles.privacyLinkText}>Privacy Policy</Text>
              </TouchableOpacity>
            </View>
            </AnimatedEntrance>
          </View>
        </ScrollView>
        </KeyboardAvoidingView>
      ) : (
        /* ================= 2. AUTHENTICATED PORTALS ================= */
        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.dashboardWrapper}>
          {/* ============================================================ */}
          {/* ==================== A. PARENT PORTAL ==================== */}
          {/* ============================================================ */}
          {activeRole === 'parent' && (
            <View style={{ flex: 1 }}>
              {/* UNIFIED ADAPTIVE TOP APP BAR */}
              {parentTab === 'home' ? (
                <>
                  <View style={styles.dashboardHeader}>
                    <View style={styles.headerLeft}>
                      {/* Left Sidebar Hamburger Button */}
                      <TouchableOpacity
                        style={styles.hamburgerBtn}
                        onPress={() => setIsSidebarOpen(true)}
                        activeOpacity={0.7}
                        accessibilityLabel="Open Navigation Menu"
                      >
                        <MenuIcon size={18} color="#FFFFFF" />
                      </TouchableOpacity>

                      <InstituteAvatarBadge
                        logoUri={instituteMeta?.has_logo && instituteMeta?.logo_url ? `${SERVER_URL}${instituteMeta.logo_url}` : null}
                        fallbackText={selectedStudent?.name ? selectedStudent.name.charAt(0).toUpperCase() : 'S'}
                        containerStyle={styles.avatarCircle}
                        textStyle={styles.avatarInitial}
                      />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.headerStudentName} numberOfLines={1}>
                          {selectedStudent?.name || 'Student'}
                        </Text>
                        <Text style={styles.headerGradeText}>
                          {instituteMeta?.name || instituteCode.toUpperCase()} • ID: #{selectedStudent?.student_id || ''}
                        </Text>
                      </View>
                    </View>

                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <TouchableOpacity onPress={handleTestSound} style={styles.soundBtn} activeOpacity={0.75}>
                        <ChimeIcon size={16} color="#FFFFFF" />
                      </TouchableOpacity>
                      <TouchableOpacity onPress={handleLogout} style={styles.logoutBtn} activeOpacity={0.75}>
                        <ExitDoorIcon size={14} color="#FFFFFF" />
                        <Text style={styles.logoutBtnText}>Logout</Text>
                      </TouchableOpacity>
                    </View>
                  </View>

                  {/* Multi-student dropdown selector */}
                  {students.length > 1 && (
                    <View style={{ backgroundColor: '#3730A3', paddingHorizontal: 16, paddingTop: 10, paddingBottom: 6 }}>
                      <DropdownPicker
                        label="SELECT ACTIVE STUDENT"
                        value={selectedStudent?.student_id}
                        options={students.map((s) => ({
                          value: s.student_id,
                          label: s.name,
                          subLabel: `ID #${s.student_id} • Grade: ${s.grade || 'All'}`,
                          icon: null,
                        }))}
                        onSelect={(val) => {
                          const found = students.find((x) => x.student_id === val);
                          if (found) {
                            setSelectedStudent(found);
                            loadStudentData(found.student_id, instituteCode);
                          }
                        }}
                        triggerStyle={{ backgroundColor: 'rgba(255,255,255,0.15)', borderColor: 'rgba(255,255,255,0.3)' }}
                      />
                    </View>
                  )}
                </>
              ) : (
                <View style={styles.subPageNavBar}>
                  <View style={styles.subPageNavSideLeft}>
                    <TouchableOpacity
                      style={styles.subPageBackPill}
                      onPress={() => setParentTab('home')}
                      activeOpacity={0.75}
                      accessibilityLabel="Back to Home"
                    >
                      <ChevronBackIcon size={16} color="#4338CA" />
                      <Text style={styles.subPageBackText}>Back</Text>
                    </TouchableOpacity>
                  </View>

                  <View style={styles.subPageTitleBox}>
                    <Text style={styles.subPageNavTitle} numberOfLines={1}>
                      {parentTab === 'attendance' && 'Attendance Logs'}
                      {parentTab === 'announcements' && 'Notices & Holidays'}
                      {parentTab === 'timetable' && 'Class Routine'}
                      {parentTab === 'tests' && 'Tests & Cumulative'}
                    </Text>
                  </View>

                  <View style={styles.subPageNavSideRight}>
                    <TouchableOpacity
                      style={styles.subPageMenuPill}
                      onPress={() => setIsSidebarOpen(true)}
                      activeOpacity={0.75}
                      accessibilityLabel="Open Navigation Menu"
                    >
                      <MenuIcon size={18} color="#4338CA" />
                    </TouchableOpacity>
                  </View>
                </View>
              )}

              {/* ================= PARENT TAB: HORIZONTAL SWIPE + SLIDE PAGER ================= */}
              <SwipeablePager
                tabs={['home', 'attendance', 'announcements', 'timetable', 'tests']}
                activeTab={parentTab}
                onTabChange={setParentTab}
                style={{ flex: 1 }}
              >
              {/* ================= PARENT TAB: HOME (ICON-BASED DASHBOARD) ================= */}
              {parentTab === 'home' && (
                <ScrollView
                  contentContainerStyle={styles.homeScrollContent}
                  refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#4F46E5']} />}
                >
                  {/* Today's Status Banner Card (Tap to open Floating Detail Sheet) */}
                  <AnimatedEntrance delay={40}>
                    <AnimatedPressableCard
                      style={styles.todayCard}
                      onPress={() => todayLatest && setDetailSheetPunch(todayLatest)}
                      disabled={!todayLatest}
                    >
                      <View style={styles.todayCardContent}>
                        <Text style={styles.todayCardLabel}>TODAY'S BIOMETRIC STATUS</Text>
                        <View style={styles.todayStatusRow}>
                          {todayLatest ? (
                            <LivePulseBadge
                              color={
                                todayLatest.is_early_exit
                                  ? '#D97706'
                                  : todayLatest.punch_type === 'ENTRY'
                                  ? '#10B981'
                                  : '#EF4444'
                              }
                              size={9}
                              style={{ marginRight: 6 }}
                            />
                          ) : (
                            <View style={[styles.statusDot, styles.dotGray]} />
                          )}
                          <Text style={styles.todayStatusText}>
                            {todayLatest
                              ? todayLatest.is_early_exit
                                ? 'Left Early'
                                : todayLatest.punch_type === 'ENTRY'
                                ? 'Currently IN Center'
                                : 'Checked OUT'
                              : 'No Punches Today'}
                          </Text>
                        </View>
                        <Text style={styles.todaySubText}>
                          {todayLatest
                            ? `Last punch at ${new Date(todayLatest.punch_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} • Tap for details ›`
                            : 'Swipe left or tap below to browse logs'}
                        </Text>
                      </View>
                      <View style={styles.todayBadge}>
                        <StatusCrest status={todayLatest ? todayLatest.punch_type : 'NONE'} size={40} />
                      </View>
                    </AnimatedPressableCard>
                  </AnimatedEntrance>

                  {/* Live Gate Telemetry Sweep on Parent Landing */}
                  <AnimatedEntrance delay={85}>
                    <LiveGateTelemetryStrip
                      label="BIOMETRIC GATE • LIVE TRACKING"
                      accent={
                        todayLatest
                          ? todayLatest.is_early_exit
                            ? '#D97706'
                            : todayLatest.punch_type === 'ENTRY'
                            ? '#10B981'
                            : '#EF4444'
                          : '#4F46E5'
                      }
                      badgeText={todayLatest ? todayLatest.punch_type : 'LIVE'}
                      statusText={
                        todayLatest
                          ? `${selectedStudent?.name || 'Student'} • ${todayLatest.is_early_exit ? 'Early Exit' : todayLatest.punch_type === 'ENTRY' ? 'Checked IN' : 'Checked OUT'}`
                          : `${selectedStudent?.name || 'Student'} • Gate Ready`
                      }
                      detailText={
                        todayLatest
                          ? `${new Date(todayLatest.punch_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} • ${todayLatest.device_name || 'Biometric Gate'} • Tap for details ›`
                          : 'Live notifications armed — swipe left to view punches & routine'
                      }
                      onPress={todayLatest ? () => setDetailSheetPunch(todayLatest) : () => setParentTab('attendance')}
                    />
                  </AnimatedEntrance>

                  {/* Course Billing Countdown / Receipts (hidden completely if unused by institute) */}
                  <ParentBillingCard
                    billing={parentBilling}
                    instituteName={instituteMeta?.name || instituteCode.toUpperCase()}
                    serverUrl={SERVER_URL}
                    parentPhone={phone}
                  />

                  {/* Push Alert Connection Warning Banner (shown when token is missing or sync failed) */}
                  {(pushStatus === 'denied' ||
                    pushStatus === 'error' ||
                    pushStatus === 'sync_failed' ||
                    pushStatus === 'unavailable') && (
                    <View style={styles.pushAlertBanner}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.pushAlertTitle}>Push Alerts Not Connected</Text>
                        <Text style={styles.pushAlertDesc}>
                          {pushErrorReason || 'Enable notifications to receive instant check-in/out alerts.'}
                        </Text>
                      </View>
                      <View style={styles.pushAlertActions}>
                        {pushStatus === 'denied' && (
                          <TouchableOpacity
                            style={styles.pushAlertBtnSecondary}
                            onPress={() => Linking.openSettings()}
                            activeOpacity={0.8}
                          >
                            <Text style={styles.pushAlertBtnSecondaryText}>Settings</Text>
                          </TouchableOpacity>
                        )}
                        <TouchableOpacity
                          style={styles.pushAlertBtnPrimary}
                          onPress={async () => {
                            const t = deviceToken || (await ensurePushToken());
                            if (t && instituteCode && phone) {
                              await syncPushTokenToServer(t, instituteCode, phone);
                            }
                          }}
                          activeOpacity={0.8}
                        >
                          <Text style={styles.pushAlertBtnPrimaryText}>Retry</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  )}

                  {/* Section Title */}
                  <View style={styles.sectionHeaderRow}>
                    <Text style={styles.homeSectionTitle}>Institute Services</Text>
                    <Text style={styles.homeSectionSubtitle}>Tap an icon to explore</Text>
                  </View>

                  {/* 2x2 ICON GRID */}
                  <View style={styles.iconGridContainer}>
                    {/* Tile 1: Attendance History */}
                    <AnimatedPressableCard
                      containerStyle={{ width: '48%' }}
                      style={[styles.gridTile, { width: '100%' }]}
                      onPress={() => setParentTab('attendance')}
                      activeOpacity={0.8}
                    >
                      <View style={[styles.tileIconContainer, { backgroundColor: '#EEF2FF' }]}>
                        <AttendancePunchesIcon size={26} color="#4F46E5" />
                      </View>
                      <View style={[styles.tilePillRow, { flexDirection: 'row', alignItems: 'center', gap: 4 }]}>
                        <LivePulseBadge color="#10B981" size={6} />
                        <Text style={styles.tileBadgeGreen}>LIVE SYNC</Text>
                      </View>
                      <Text style={styles.tileTitle}>Attendance</Text>
                      <Text style={styles.tileSubtitle}>Punch history & early exits</Text>
                      <Text style={[styles.tileActionLink, { color: '#4F46E5' }]}>View Logs ›</Text>
                    </AnimatedPressableCard>

                    {/* Tile 2: Notices & Holidays */}
                    <AnimatedPressableCard
                      containerStyle={{ width: '48%' }}
                      style={[styles.gridTile, { width: '100%' }]}
                      onPress={() => setParentTab('announcements')}
                      activeOpacity={0.8}
                    >
                      <View style={[styles.tileIconContainer, { backgroundColor: '#FEF3C7' }]}>
                        <MegaphoneNoticeIcon size={26} color="#D97706" />
                      </View>
                      <View style={styles.tilePillRow}>
                        <Text style={styles.tileBadgeAmber}>
                          {announcements.filter((item) => {
                            const sg = (selectedStudent?.grade || '').trim().toLowerCase();
                            const bg = (item.batch_grade || 'All').trim().toLowerCase();
                            return bg === 'all' || !sg || bg === sg;
                          }).length}{' '}
                          Active
                        </Text>
                      </View>
                      <Text style={styles.tileTitle}>Notice Board</Text>
                      <Text style={styles.tileSubtitle}>Holidays & rescheduled classes</Text>
                      <Text style={[styles.tileActionLink, { color: '#D97706' }]}>Open Board ›</Text>
                    </AnimatedPressableCard>

                    {/* Tile 3: Weekly Timetable */}
                    <AnimatedPressableCard
                      containerStyle={{ width: '48%' }}
                      style={[styles.gridTile, { width: '100%' }]}
                      onPress={() => setParentTab('timetable')}
                      activeOpacity={0.8}
                    >
                      <View style={[styles.tileIconContainer, { backgroundColor: '#E0F2FE' }]}>
                        <ScheduleCalendarIcon size={26} color="#0284C7" />
                      </View>
                      <View style={styles.tilePillRow}>
                        <Text style={styles.tileBadgeBlue}>Mon – Sun</Text>
                      </View>
                      <Text style={styles.tileTitle}>Timetable</Text>
                      <Text style={styles.tileSubtitle}>Weekly class routine & faculty</Text>
                      <Text style={[styles.tileActionLink, { color: '#0284C7' }]}>Check Routine ›</Text>
                    </AnimatedPressableCard>

                    {/* Tile 4: Test Results & Cumulative Tracking */}
                    <AnimatedPressableCard
                      containerStyle={{ width: '48%' }}
                      style={[styles.gridTile, { width: '100%' }]}
                      onPress={() => setParentTab('tests')}
                      activeOpacity={0.8}
                    >
                      <View style={[styles.tileIconContainer, { backgroundColor: '#DCFCE7' }]}>
                        <AnalyticsTrendIcon size={26} color="#059669" />
                      </View>
                      <View style={styles.tilePillRow}>
                        <Text style={styles.tileBadgeEmerald}>
                          {cumulativeTests?.overall_improvement !== undefined
                            ? `${cumulativeTests.overall_improvement >= 0 ? '+' : ''}${cumulativeTests.overall_improvement}%`
                            : 'Track'}
                        </Text>
                      </View>
                      <Text style={styles.tileTitle}>Test Results</Text>
                      <Text style={styles.tileSubtitle}>Scores & cumulative progress</Text>
                      <Text style={[styles.tileActionLink, { color: '#059669' }]}>View Scores ›</Text>
                    </AnimatedPressableCard>
                  </View>
                </ScrollView>
              )}

              {/* ================= PARENT TAB: ATTENDANCE LOGS ================= */}
              {parentTab === 'attendance' && (
                <View style={{ flex: 1 }}>
                  <View style={styles.liveStatusBar}>
                    <View style={styles.liveIndicatorRow}>
                      <LivePulseBadge color="#10B981" size={8} style={{ marginRight: 6 }} />
                      <Text style={styles.liveIndicatorText}>LIVE BIOMETRIC SYNC</Text>
                    </View>
                    <TouchableOpacity style={styles.refreshBtn} onPress={onRefresh} disabled={refreshing}>
                      {refreshing ? (
                        <ActivityIndicator size="small" color="#4F46E5" style={{ marginRight: 4 }} />
                      ) : (
                        <SyncCycleIcon size={12} color="#4F46E5" />
                      )}
                      <Text style={styles.refreshBtnText}>{refreshing ? 'Syncing...' : 'Refresh'}</Text>
                    </TouchableOpacity>
                  </View>

                  <FlatList
                    data={attendanceLogs}
                    keyExtractor={(item) => item.id.toString()}
                    renderItem={renderAttendanceItem}
                    refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#4F46E5']} />}
                    contentContainerStyle={[styles.listContent, { paddingBottom: 100 }]}
                    ListEmptyComponent={
                      <View style={styles.emptyState}>
                        <EmptyAttendanceGraphic size={56} />
                        <Text style={styles.emptyTitle}>No Attendance Records Found</Text>
                        <Text style={styles.emptyDesc}>Logs appear here immediately when {selectedStudent?.name} punches at the center.</Text>
                      </View>
                    }
                  />
                </View>
              )}

              {/* ================= PARENT TAB: ANNOUNCEMENTS & HOLIDAYS ================= */}
              {parentTab === 'announcements' && (
                <FlatList
                  data={announcements.filter((item) => {
                    const sg = (selectedStudent?.grade || '').trim().toLowerCase();
                    const bg = (item.batch_grade || 'All').trim().toLowerCase();
                    return bg === 'all' || !sg || bg === sg;
                  })}
                  keyExtractor={(item) => item.id.toString()}
                  refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#4F46E5']} />}
                  contentContainerStyle={[styles.listContent, { paddingBottom: 100 }]}
                  ListHeaderComponent={
                    <View style={styles.subHeaderBox}>
                      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                        <MegaphoneNoticeIcon size={18} color="#D97706" />
                        <Text style={[styles.subHeaderTitle, { marginLeft: 8 }]}>Institute Notice Board</Text>
                      </View>
                      <Text style={styles.subHeaderDesc}>Official notifications for holidays, class reschedules, and academic notices.</Text>
                    </View>
                  }
                  renderItem={({ item }) => {
                    const isHoliday = item.category === 'HOLIDAY';
                    const isReschedule = item.category === 'CLASS_CHANGE';
                    const isExam = item.category === 'EXAM';
                    return (
                      <View style={[styles.announcementCard, isHoliday && styles.annCardHoliday, isReschedule && styles.annCardReschedule]}>
                        <View style={styles.annTopRow}>
                          <View style={[
                            styles.categoryPill,
                            isHoliday && styles.pillHoliday,
                            isReschedule && styles.pillReschedule,
                            isExam && styles.pillExam,
                          ]}>
                            <Text style={styles.categoryPillText}>
                              {isHoliday ? 'HOLIDAY' : isReschedule ? 'CLASS RESCHEDULE' : isExam ? 'EXAM NOTICE' : 'NOTICE'}
                            </Text>
                          </View>
                          {item.effective_date && (
                            <View style={[styles.datePill, { flexDirection: 'row', alignItems: 'center' }]}>
                              <CalendarBadgeIcon size={12} color="#4338CA" />
                              <Text style={[styles.datePillText, { marginLeft: 4 }]}>{item.effective_date}</Text>
                            </View>
                          )}
                        </View>
                        <Text style={styles.annTitle}>{item.title}</Text>
                        <Text style={styles.annDesc}>{item.description}</Text>
                        <Text style={styles.annMeta}>Posted by {item.created_by || 'Institute'} • Batch: {item.batch_grade || 'All'}</Text>
                      </View>
                    );
                  }}
                  ListEmptyComponent={
                    <View style={styles.emptyState}>
                      <View style={{ marginBottom: 12 }}>
                        <MegaphoneNoticeIcon size={44} color="#CBD5E1" />
                      </View>
                      <Text style={styles.emptyTitle}>No Announcements</Text>
                      <Text style={styles.emptyDesc}>No active notices or holiday announcements at this time.</Text>
                    </View>
                  }
                />
              )}

              {/* ================= PARENT TAB: WEEKLY TIMETABLE ================= */}
              {parentTab === 'timetable' && (() => {
                const studentGrade = (selectedStudent?.grade || '').trim().toLowerCase();
                const visibleImages = timetableImages.filter((img) => {
                  const g = (img.grade || 'All').trim().toLowerCase();
                  return g === 'all' || !studentGrade || g === studentGrade;
                });
                return (
                <View style={{ flex: 1 }}>
                  {/* Timetable Day Dropdown Selector */}
                  <View style={{ paddingHorizontal: 16, paddingTop: 12 }}>
                    <DropdownPicker
                      label="SELECT TIMETABLE DAY"
                      value={selectedTimetableDay}
                      options={DAYS_OF_WEEK.map((d) => {
                        const isToday = d === DAYS_OF_WEEK[new Date().getDay() === 0 ? 6 : new Date().getDay() - 1];
                        return {
                          value: d,
                          label: `${d} Schedule`,
                          subLabel: isToday ? 'Current Day (Today)' : '',
                          badge: isToday ? 'Today' : null,
                          icon: null,
                        };
                      })}
                      onSelect={setSelectedTimetableDay}
                    />
                  </View>

                  <FlatList
                    data={timetableSlots.filter((s) => {
                      const dayOk = (s.day || '').toLowerCase() === selectedTimetableDay.toLowerCase();
                      if (!dayOk) return false;
                      const sg = (selectedStudent?.grade || '').trim().toLowerCase();
                      const bg = (s.grade || 'All').trim().toLowerCase();
                      return bg === 'all' || !sg || bg === sg;
                    })}
                    keyExtractor={(item) => item.id.toString()}
                    refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#4F46E5']} />}
                    contentContainerStyle={[styles.listContent, { paddingBottom: 100 }]}
                    ListHeaderComponent={
                      <View>
                        {visibleImages.map((img) => (
                          <TouchableOpacity
                            key={img.id}
                            activeOpacity={0.9}
                            onPress={() => setFullscreenTtImageUrl(`${SERVER_URL}${img.image_url}`)}
                            style={{
                              backgroundColor: '#FFFFFF',
                              borderRadius: 18,
                              padding: 12,
                              marginBottom: 14,
                              borderWidth: 1,
                              borderColor: '#E2E8F0',
                            }}
                          >
                            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                              <View style={{ flex: 1 }}>
                                <Text style={{ fontSize: 14, fontWeight: '800', color: '#0F172A' }}>
                                  {img.title || 'Weekly Timetable'}
                                </Text>
                                <Text style={{ fontSize: 11, color: '#64748B' }}>
                                  {img.grade || 'All'} • Tap image to zoom fullscreen
                                </Text>
                              </View>
                              <Text style={{ fontSize: 11, fontWeight: '800', color: '#4F46E5' }}>Zoom ›</Text>
                            </View>
                            <Image
                              source={{ uri: `${SERVER_URL}${img.image_url}` }}
                              style={{ width: '100%', height: 220, borderRadius: 12, backgroundColor: '#F8FAFC' }}
                              resizeMode="contain"
                            />
                          </TouchableOpacity>
                        ))}
                        <View style={styles.subHeaderBox}>
                          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                            <ScheduleCalendarIcon size={18} color="#0284C7" />
                            <Text style={[styles.subHeaderTitle, { marginLeft: 8 }]}>{selectedTimetableDay} Class Schedule</Text>
                          </View>
                          <Text style={styles.subHeaderDesc}>Routine for {selectedStudent?.institute_name || 'Institute'}</Text>
                        </View>
                      </View>
                    }
                    renderItem={({ item }) => (
                      <View style={styles.timetableCard}>
                        {/* Header Row: Time Badge & Room Pill */}
                        <View style={styles.ttHeaderRow}>
                          <View style={styles.timeBadge}>
                            <ScheduleCalendarIcon size={12} color="#4338CA" />
                            <Text style={styles.timeBadgeText}>{item.time_slot}</Text>
                          </View>
                          {item.room ? (
                            <View style={styles.roomBadge}>
                              <Text style={styles.roomBadgeText}>Room {item.room}</Text>
                            </View>
                          ) : null}
                        </View>

                        {/* Subject Title */}
                        <Text style={styles.ttSubjectText}>{item.subject}</Text>

                        {/* Meta Tags Footer */}
                        <View style={styles.ttMetaRow}>
                          {item.teacher ? (
                            <View style={styles.ttMetaItem}>
                              <Text style={styles.ttMetaLabel}>Faculty: </Text>
                              <Text style={styles.ttMetaVal}>{item.teacher}</Text>
                            </View>
                          ) : null}
                          {item.grade ? (
                            <View style={styles.ttMetaItem}>
                              <Text style={styles.ttMetaLabel}>Batch: </Text>
                              <Text style={styles.ttMetaVal}>{item.grade}</Text>
                            </View>
                          ) : null}
                        </View>
                      </View>
                    )}
                    ListEmptyComponent={
                      visibleImages.length > 0 ? (
                        <View style={[styles.emptyState, { paddingVertical: 20 }]}>
                          <Text style={styles.emptyDesc}>Full weekly timetable image is shown above.</Text>
                        </View>
                      ) : (
                        <View style={styles.emptyState}>
                          <View style={{ marginBottom: 12 }}>
                            <ScheduleCalendarIcon size={44} color="#CBD5E1" />
                          </View>
                          <Text style={styles.emptyTitle}>No Classes on {selectedTimetableDay}</Text>
                          <Text style={styles.emptyDesc}>Enjoy your study break or revision time.</Text>
                        </View>
                      )
                    }
                  />
                </View>
                );
              })()}

              {/* ================= PARENT TAB: TESTS & CUMULATIVE TRACKING ================= */}
              {parentTab === 'tests' && (
                <ScrollView
                  contentContainerStyle={[styles.listContent, { paddingBottom: 100 }]}
                  refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#4F46E5']} />}
                >
                  {cumulativeTests ? (
                    <View>
                      {/* CUMULATIVE SUMMARY CARD */}
                      <View style={styles.cumulativeHeaderCard}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 6 }}>
                          <AnalyticsTrendIcon size={20} color="#4F46E5" />
                          <Text style={[styles.cumulativeCardTitle, { marginLeft: 8, marginBottom: 0 }]}>
                            Cumulative Performance Tracking
                          </Text>
                        </View>
                        <Text style={styles.cumulativeCardSub}>
                          Tracking test-by-test academic progression for {cumulativeTests.student_name}
                        </Text>

                        {/* Stat Badges */}
                        <View style={styles.statGrid}>
                          <View style={styles.statBox}>
                            <Text style={styles.statValue}>
                              {cumulativeTests.overall_improvement > 0 ? `+${cumulativeTests.overall_improvement}%` : `${cumulativeTests.overall_improvement}%`}
                            </Text>
                            <Text style={styles.statLabel}>Growth (T1 to Latest)</Text>
                          </View>
                          <View style={styles.statBox}>
                            <Text style={styles.statValue}>{cumulativeTests.average_percentage}%</Text>
                            <Text style={styles.statLabel}>Average Score</Text>
                          </View>
                          <View style={styles.statBox}>
                            <Text style={styles.statValue}>{cumulativeTests.highest_percentage}%</Text>
                            <Text style={styles.statLabel}>Best Score</Text>
                          </View>
                          <View style={styles.statBox}>
                            <AnimatedCounter value={cumulativeTests.total_tests || 0} style={styles.statValue} />
                            <Text style={styles.statLabel}>Tests Taken</Text>
                          </View>
                        </View>

                        <View style={{ marginTop: 10 }}>
                          <AnimatedProgressBar
                            percent={cumulativeTests.average_percentage || 0}
                            color="#4F46E5"
                            trackColor="#E2E8F0"
                            height={6}
                          />
                        </View>

                        {/* Progression Stepper */}
                        {Array.isArray(cumulativeTests.timeline) && cumulativeTests.timeline.length > 1 && (
                          <View style={styles.stepperContainer}>
                            <Text style={styles.stepperTitle}>Progression Timeline</Text>
                            <View style={styles.stepperRow}>
                              {cumulativeTests.timeline.map((item, idx) => (
                                <View key={item.test_id} style={styles.stepItem}>
                                  <View style={[styles.stepCircle, idx === cumulativeTests.timeline.length - 1 && styles.stepCircleActive]}>
                                    <Text style={styles.stepCircleText}>{item.percentage}%</Text>
                                  </View>
                                  <Text style={styles.stepLabel} numberOfLines={1}>T{item.test_index}</Text>
                                  {idx > 0 && (
                                    <View style={styles.stepDeltaBadge}>
                                      <Text style={styles.stepDeltaText}>
                                        {item.delta_from_previous >= 0 ? `+${item.delta_from_previous}%` : `${item.delta_from_previous}%`}
                                      </Text>
                                    </View>
                                  )}
                                </View>
                              ))}
                            </View>
                          </View>
                        )}
                      </View>

                      {/* INDIVIDUAL TEST SCORE CARDS */}
                      <Text style={[styles.sectionHeading, { marginTop: 18, marginBottom: 8 }]}>
                        Test History & Teacher Remarks
                      </Text>

                      {cumulativeTests.timeline?.map((test) => (
                        <View key={test.test_id} style={styles.testScoreCard}>
                          <View style={styles.testCardTop}>
                            <View style={{ flex: 1 }}>
                              <Text style={styles.testNameText}>{test.test_name}</Text>
                              <Text style={styles.testSubjectText}>{test.subject} • {test.test_date || 'Recent'}</Text>
                            </View>
                            <View style={styles.scorePill}>
                              <Text style={styles.scorePillMain}>{test.marks_obtained}/{test.max_marks}</Text>
                              <Text style={styles.scorePillPct}>{test.percentage}%</Text>
                            </View>
                          </View>

                          {test.delta_from_previous !== 0 && (
                            <View style={styles.testDeltaRow}>
                              <Text style={[styles.testDeltaLabel, test.delta_from_previous > 0 ? styles.deltaUp : styles.deltaDown]}>
                                {test.delta_from_previous > 0 ? `▲ Improved by +${test.delta_from_previous}% from previous test` : `▼ Dropped by ${test.delta_from_previous}% from previous test`}
                              </Text>
                            </View>
                          )}

                          {test.remarks && (
                            <View style={styles.remarksBox}>
                              <Text style={styles.remarksLabel}>Teacher Note: </Text>
                              <Text style={styles.remarksText}>{test.remarks}</Text>
                            </View>
                          )}

                          {(test.has_question_paper || test.has_answer_sheet) && (
                            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
                              {test.has_question_paper && test.question_paper_url && (
                                <TouchableOpacity
                                  style={[styles.cardActionBtn, styles.cardActionBtnBlue, { flex: 0 }]}
                                  onPress={() =>
                                    openMaskedFile(
                                      test.question_paper_url,
                                      test.question_paper_name || `Question_Paper_${test.name}.pdf`,
                                      `${test.name} • Question Paper`
                                    )
                                  }
                                >
                                  <Text style={[styles.cardActionBtnText, { color: '#0284C7' }]}>View Question Paper</Text>
                                </TouchableOpacity>
                              )}
                              {test.has_answer_sheet && test.answer_sheet_url && (
                                <TouchableOpacity
                                  style={[styles.cardActionBtn, { flex: 0, backgroundColor: '#DCFCE7', borderColor: '#86EFAC' }]}
                                  onPress={() =>
                                    openMaskedFile(
                                      test.answer_sheet_url,
                                      test.answer_sheet_name || `Answer_Sheet_${test.name}.pdf`,
                                      `${test.name} • Answer Sheet`
                                    )
                                  }
                                >
                                  <Text style={[styles.cardActionBtnText, { color: '#166534' }]}>View Answer Sheet</Text>
                                </TouchableOpacity>
                              )}
                            </View>
                          )}
                        </View>
                      ))}
                    </View>
                  ) : (
                    <View style={styles.emptyState}>
                      <View style={{ marginBottom: 12 }}>
                        <GradeClipboardIcon size={44} color="#CBD5E1" />
                      </View>
                      <Text style={styles.emptyTitle}>No Test Records</Text>
                      <Text style={styles.emptyDesc}>Published test results and cumulative growth tracking will appear here.</Text>
                    </View>
                  )}
                </ScrollView>
              )}
              </SwipeablePager>

              {/* PARENT FLOATING KEYBOARD DISMISS TOOLBAR */}
              {keyboardVisible && (
                <View style={styles.keyboardToolbar}>
                  <TouchableOpacity
                    style={[styles.keyboardToolbarDismissBtn, { flexDirection: 'row', alignItems: 'center' }]}
                    onPress={() => Keyboard.dismiss()}
                    activeOpacity={0.75}
                  >
                    <CloseIcon size={12} color="#E0E7FF" />
                    <Text style={[styles.keyboardToolbarDismissText, { marginLeft: 6 }]}>Hide Keyboard</Text>
                  </TouchableOpacity>
                </View>
              )}

              {/* PARENT MORPHING BOTTOM NAVIGATION BAR */}
              {!keyboardVisible && (
                <MorphingBottomBar
                  activeKey={parentTab}
                  onSelect={(k) => setParentTab(k)}
                  items={[
                    { key: 'home', label: 'Home', renderIcon: (c, s) => <HomeTabIcon size={s} color={c} /> },
                    { key: 'attendance', label: 'Punches', renderIcon: (c, s) => <AttendancePunchesIcon size={s} color={c} /> },
                    { key: 'announcements', label: 'Notices', renderIcon: (c, s) => <MegaphoneNoticeIcon size={s} color={c} /> },
                    { key: 'timetable', label: 'Routine', renderIcon: (c, s) => <ScheduleCalendarIcon size={s} color={c} /> },
                    { key: 'tests', label: 'Tests', renderIcon: (c, s) => <AnalyticsTrendIcon size={s} color={c} /> },
                  ]}
                />
              )}

              {/* Left Sidebar Drawer for Parent */}
              <SidebarDrawer
                isOpen={isSidebarOpen}
                onClose={() => setIsSidebarOpen(false)}
                role="parent"
                userProfile={{
                  name: selectedStudent?.name,
                  id: selectedStudent?.student_id,
                  instituteName: instituteMeta?.name || instituteCode.toUpperCase(),
                  logoUrl: instituteMeta?.has_logo && instituteMeta?.logo_url ? `${SERVER_URL}${instituteMeta.logo_url}` : null,
                  phone: phone,
                }}
                activeTab={parentTab}
                onNavigate={(t) => setParentTab(t)}
                onLogout={handleLogout}
                onTestSound={handleTestSound}
                onRefresh={onRefresh}
                onOpenBranding={() => {
                  setBrandingFirstTimePrompt(false);
                  setBrandingModalVisible(true);
                }}
                counts={{
                  announcements: announcements.length,
                  classes: timetableSlots.length,
                  tests: cumulativeTests?.total_tests || 0,
                }}
                studentsList={students}
                selectedStudentId={selectedStudent?.student_id}
                onSelectStudent={(st) => {
                  setSelectedStudent(st);
                  loadStudentData(st.student_id, instituteCode);
                }}
              />
            </View>
          )}

          {/* ============================================================ */}
          {/* ==================== B. TEACHER PORTAL =================== */}
          {/* ============================================================ */}
          {activeRole === 'teacher' && (
            <View style={{ flex: 1 }}>
              {/* UNIFIED ADAPTIVE TOP APP BAR */}
              {teacherTab === 'home' ? (
                /* --- A. HOME TOP APP BAR --- */
                <View style={styles.dashboardHeader}>
                  <View style={styles.headerLeft}>
                    {/* Left Sidebar Hamburger Button */}
                    <TouchableOpacity
                      style={styles.hamburgerBtn}
                      onPress={() => setIsSidebarOpen(true)}
                      activeOpacity={0.7}
                      accessibilityLabel="Open Navigation Menu"
                    >
                      <MenuIcon size={18} color="#FFFFFF" />
                    </TouchableOpacity>

                    <InstituteAvatarBadge
                      logoUri={instituteMeta?.has_logo && instituteMeta?.logo_url ? `${SERVER_URL}${instituteMeta.logo_url}` : null}
                      fallbackText={teacherData?.name ? teacherData.name.charAt(0).toUpperCase() : 'T'}
                      containerStyle={[styles.avatarCircle, { backgroundColor: '#EDE9FE' }]}
                      textStyle={[styles.avatarInitial, { color: '#6D28D9' }]}
                    />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={styles.headerStudentName} numberOfLines={1} ellipsizeMode="tail">
                        {teacherData?.name || 'Faculty Member'}
                      </Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 3, gap: 6 }}>
                        <View
                          style={{
                            backgroundColor: teacherData?.is_payroll_admin ? '#F59E0B' : 'rgba(255,255,255,0.2)',
                            paddingHorizontal: 6,
                            paddingVertical: 1.5,
                            borderRadius: 99,
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 4,
                            flexShrink: 0,
                          }}
                        >
                          <LivePulseBadge color={teacherData?.is_payroll_admin ? '#0F172A' : '#34D399'} size={4.5} />
                          <Text style={{ fontSize: 9, fontWeight: '900', color: teacherData?.is_payroll_admin ? '#0F172A' : '#FFFFFF' }}>
                            {teacherData?.is_payroll_admin ? 'ADMIN' : 'FACULTY'}
                          </Text>
                        </View>
                        <Text style={[styles.headerGradeText, { marginTop: 0, flexShrink: 1 }]} numberOfLines={1} ellipsizeMode="tail">
                          {instituteMeta?.name || instituteCode.toUpperCase()} • {teacherData?.subject || 'Teacher'}
                        </Text>
                      </View>
                    </View>
                  </View>

                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                    <TouchableOpacity onPress={handleTestSound} style={styles.soundBtn} activeOpacity={0.75}>
                      <ChimeIcon size={16} color="#FFFFFF" />
                    </TouchableOpacity>
                    <TouchableOpacity onPress={handleLogout} style={styles.logoutBtn} activeOpacity={0.75}>
                      <ExitDoorIcon size={14} color="#FFFFFF" />
                      <Text style={styles.logoutBtnText}>Logout</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ) : (
                /* --- B. DEDICATED SUB-PAGE APP BAR (Sleek, Clean, No Double Header) --- */
                <View style={styles.subPageNavBar}>
                  <View style={styles.subPageNavSideLeft}>
                    <TouchableOpacity
                      style={styles.subPageBackPill}
                      onPress={() => setTeacherTab('home')}
                      activeOpacity={0.75}
                      accessibilityLabel="Back to Dashboard"
                    >
                      <ChevronBackIcon size={16} color="#4338CA" />
                      <Text style={styles.subPageBackText}>Back</Text>
                    </TouchableOpacity>
                  </View>

                  <View style={styles.subPageTitleBox}>
                    <Text style={styles.subPageNavTitle} numberOfLines={1}>
                      {teacherTab === 'live_feed' && 'Live Biometric Feed'}
                      {(teacherTab === 'students_mgmt' || teacherTab === 'classes_mgmt') && 'Students & Batches'}
                      {(teacherTab === 'teachers_mgmt' || teacherTab === 'payroll_mgmt') && 'Faculty & Payslips'}
                      {teacherTab === 'early_out' && 'Early Departure'}
                      {teacherTab === 'notices' && 'Broadcast Notice'}
                      {teacherTab === 'timetable_mgmt' && 'Routine Manager'}
                      {teacherTab === 'tests_mgmt' && 'Grade Tests'}
                      {teacherTab === 'billing_mgmt' && 'Course Billing'}
                      {teacherTab === 'payroll_mgmt' && 'Faculty Payslips'}
                      {teacherTab === 'expenses_mgmt' && 'Company & Marketing'}
                      {teacherTab === 'enquiries_mgmt' && 'Enquiries & Leads'}
                    </Text>
                  </View>

                  <View style={styles.subPageNavSideRight}>
                    <TouchableOpacity
                      style={styles.subPageMenuPill}
                      onPress={() => setIsSidebarOpen(true)}
                      activeOpacity={0.75}
                      accessibilityLabel="Open Navigation Menu"
                    >
                      <MenuIcon size={18} color="#4338CA" />
                    </TouchableOpacity>
                  </View>
                </View>
              )}

              {/* ================= TEACHER & ADMIN SWIPE PAGER ================= */}
              <SwipeablePager
                tabs={['home', 'early_out', 'notices', 'timetable_mgmt', 'tests_mgmt']}
                activeTab={teacherTab}
                onTabChange={setTeacherTab}
                style={{ flex: 1 }}
              >
              {/* ================= TEACHER TAB: HOME (ICON-BASED DASHBOARD) ================= */}
              {teacherTab === 'home' && (() => {
                const uniqueParentsCount = new Set(allStudents.map((s) => s.parent_phone).filter(Boolean)).size;
                const appConnectedCount = allStudents.filter((s) => !!(s.app_connected || s.parent_fcm_token)).length;
                const todayStr = new Date().toDateString();
                const todayPunchesCount = livePunches.filter(
                  (p) => p.punch_time && new Date(p.punch_time).toDateString() === todayStr
                ).length;

                return (
                <ScrollView
                  contentContainerStyle={styles.homeScrollContent}
                  refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#4F46E5']} />}
                >
                  {/* Faculty / Admin Overview Card with Animated Counters */}
                  <AnimatedEntrance delay={40}>
                    <View style={styles.teacherOverviewCard}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 4 }}>
                        <AcademyEmblem size={22} color="#4F46E5" />
                        <Text style={[styles.teacherOverviewTitle, { marginLeft: 8, marginBottom: 0 }]}>
                          {teacherData?.is_payroll_admin ? 'Admin Control Center' : 'Faculty Control Center'}
                        </Text>
                      </View>
                      <Text style={styles.teacherOverviewSub}>
                        Manage students, faculty, live biometric feeds, notices, routine, and test grades.
                      </Text>

                      {/* Live Optical Biometric Gate Sweep & Latest Scan Ticker */}
                      {(() => {
                        const latest = livePunches && livePunches.length > 0 ? livePunches[0] : null;
                        const accentColor = latest
                          ? latest.is_early_exit
                            ? '#D97706'
                            : latest.punch_type === 'ENTRY'
                            ? '#10B981'
                            : '#EF4444'
                          : '#4F46E5';
                        return (
                          <LiveGateTelemetryStrip
                            label="BIOMETRIC GATE • LIVE STREAM"
                            accent={accentColor}
                            badgeText={latest ? latest.punch_type : 'ARMED'}
                            statusText={
                              latest
                                ? `${latest.student_name || `ID #${latest.student_id}`} • ${latest.is_early_exit ? 'Early Exit' : latest.punch_type}`
                                : 'Terminal Ready • Real-Time Sync'
                            }
                            detailText={
                              latest
                                ? `${latest.punch_time ? new Date(latest.punch_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Just now'} • ${latest.device_name || 'Biometric Gate'} • Tap for details ›`
                                : 'Polling every 5s — tap to open Live Biometric Feed ›'
                            }
                            onPress={() => (latest ? setDetailSheetPunch(latest) : setTeacherTab('live_feed'))}
                          />
                        );
                      })()}

                      {/* 6-Stat Grid (3x2) with Animated Counters */}
                      <View style={styles.teacherStatsGridWrap}>
                        <TouchableOpacity
                          style={styles.teacherStatBox3Col}
                          onPress={() => setTeacherTab('students_mgmt')}
                          activeOpacity={0.7}
                        >
                          <AnimatedCounter value={allStudents.length} style={styles.teacherStatVal} />
                          <Text style={styles.teacherStatLbl}>Students</Text>
                          <Text style={styles.statHintText}>Directory ›</Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={styles.teacherStatBox3Col}
                          onPress={() => setTeacherTab('teachers_mgmt')}
                          activeOpacity={0.7}
                        >
                          <AnimatedCounter value={teachersList.length} style={[styles.teacherStatVal, { color: '#7C3AED' }]} />
                          <Text style={styles.teacherStatLbl}>Faculty</Text>
                          <Text style={[styles.statHintText, { color: '#7C3AED' }]}>Manage ›</Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={styles.teacherStatBox3Col}
                          onPress={() => setTeacherTab('students_mgmt')}
                          activeOpacity={0.7}
                        >
                          <AnimatedCounter value={uniqueParentsCount} style={[styles.teacherStatVal, { color: '#4338CA' }]} />
                          <Text style={styles.teacherStatLbl}>Parents</Text>
                          <Text style={styles.statHintText}>Contacts ›</Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={styles.teacherStatBox3Col}
                          onPress={() => setTeacherTab('students_mgmt')}
                          activeOpacity={0.7}
                        >
                          <AnimatedCounter value={appConnectedCount} style={[styles.teacherStatVal, { color: '#059669' }]} />
                          <Text style={styles.teacherStatLbl}>Connected</Text>
                          <Text style={[styles.statHintText, { color: '#059669' }]}>App Sync ›</Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={styles.teacherStatBox3Col}
                          onPress={() => setTeacherTab('live_feed')}
                          activeOpacity={0.7}
                        >
                          <AnimatedCounter value={todayPunchesCount} style={[styles.teacherStatVal, { color: '#D97706' }]} />
                          <Text style={styles.teacherStatLbl}>Today Punches</Text>
                          <Text style={[styles.statHintText, { color: '#D97706' }]}>Live Feed ›</Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={styles.teacherStatBox3Col}
                          onPress={() => setTeacherTab('notices')}
                          activeOpacity={0.7}
                        >
                          <AnimatedCounter value={announcements.length} style={[styles.teacherStatVal, { color: '#0284C7' }]} />
                          <Text style={styles.teacherStatLbl}>Notices</Text>
                          <Text style={[styles.statHintText, { color: '#0284C7' }]}>Broadcast ›</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  </AnimatedEntrance>

                  {/* Section Title */}
                  <View style={styles.sectionHeaderRow}>
                    <Text style={styles.homeSectionTitle}>Institute Portal Services</Text>
                    <Text style={styles.homeSectionSubtitle}>All web portal controls in one place</Text>
                  </View>

                  {/* TEACHER SERVICES GRID */}
                  <View style={styles.iconGridContainer}>
                    {/* Tile 1: Early Exit */}
                    <AnimatedPressableCard
                      containerStyle={{ width: '48%' }}
                      style={[styles.gridTile, { width: '100%' }]}
                      onPress={() => setTeacherTab('early_out')}
                      activeOpacity={0.8}
                    >
                      <View style={[styles.tileIconContainer, { backgroundColor: '#FEE2E2' }]}>
                        <DepartureShieldIcon size={26} color="#DC2626" />
                      </View>
                      <View style={styles.tilePillRow}>
                        <Text style={styles.tileBadgeRed}>Instant Alert</Text>
                      </View>
                      <Text style={styles.tileTitle}>Early Exit Log</Text>
                      <Text style={styles.tileSubtitle}>Mark student out & alert parent</Text>
                      <Text style={[styles.tileActionLink, { color: '#DC2626' }]}>Record Exit ›</Text>
                    </AnimatedPressableCard>

                    {/* Tile 2: Declare Notice */}
                    <AnimatedPressableCard
                      containerStyle={{ width: '48%' }}
                      style={[styles.gridTile, { width: '100%' }]}
                      onPress={() => setTeacherTab('notices')}
                      activeOpacity={0.8}
                    >
                      <View style={[styles.tileIconContainer, { backgroundColor: '#FEF3C7' }]}>
                        <MegaphoneNoticeIcon size={26} color="#D97706" />
                      </View>
                      <View style={styles.tilePillRow}>
                        <Text style={styles.tileBadgeAmber}>Broadcast</Text>
                      </View>
                      <Text style={styles.tileTitle}>Declare Notice</Text>
                      <Text style={styles.tileSubtitle}>Broadcast holiday & reschedule</Text>
                      <Text style={[styles.tileActionLink, { color: '#D97706' }]}>Post Notice ›</Text>
                    </AnimatedPressableCard>

                    {/* Tile 3: Timetable Manager */}
                    <AnimatedPressableCard
                      containerStyle={{ width: '48%' }}
                      style={[styles.gridTile, { width: '100%' }]}
                      onPress={() => setTeacherTab('timetable_mgmt')}
                      activeOpacity={0.8}
                    >
                      <View style={[styles.tileIconContainer, { backgroundColor: '#E0F2FE' }]}>
                        <ScheduleCalendarIcon size={26} color="#0284C7" />
                      </View>
                      <View style={styles.tilePillRow}>
                        <Text style={styles.tileBadgeBlue}>Schedule</Text>
                      </View>
                      <Text style={styles.tileTitle}>Timetable</Text>
                      <Text style={styles.tileSubtitle}>Set weekly routine Mon–Sun</Text>
                      <Text style={[styles.tileActionLink, { color: '#0284C7' }]}>Manage Routine ›</Text>
                    </AnimatedPressableCard>

                    {/* Tile 4: Tests & Grading */}
                    <AnimatedPressableCard
                      containerStyle={{ width: '48%' }}
                      style={[styles.gridTile, { width: '100%' }]}
                      onPress={() => setTeacherTab('tests_mgmt')}
                      activeOpacity={0.8}
                    >
                      <View style={[styles.tileIconContainer, { backgroundColor: '#EDE9FE' }]}>
                        <GradeClipboardIcon size={26} color="#7C3AED" />
                      </View>
                      <View style={styles.tilePillRow}>
                        <Text style={styles.tileBadgePurple}>Marks Entry</Text>
                      </View>
                      <Text style={styles.tileTitle}>Grade Tests</Text>
                      <Text style={styles.tileSubtitle}>Create, edit, delete & grade tests</Text>
                      <Text style={[styles.tileActionLink, { color: '#7C3AED' }]}>Grade Now ›</Text>
                    </AnimatedPressableCard>

                    {/* Tile 5: Unified Students & Batches */}
                    <AnimatedPressableCard
                      containerStyle={{ width: '48%' }}
                      style={[styles.gridTile, { width: '100%' }]}
                      onPress={() => {
                        setStudentsSubTab('directory');
                        setTeacherTab('students_mgmt');
                      }}
                      activeOpacity={0.8}
                    >
                      <View style={[styles.tileIconContainer, { backgroundColor: '#EEF2FF' }]}>
                        <UsersDirectoryIcon size={26} color="#4F46E5" />
                      </View>
                      <View style={styles.tilePillRow}>
                        <Text style={styles.tileBadgeBlue}>{allStudents.length} Students • {instituteClasses.length} Batches</Text>
                      </View>
                      <Text style={styles.tileTitle}>Students & Batches</Text>
                      <Text style={styles.tileSubtitle}>Enroll students, classes & test growth</Text>
                      <Text style={[styles.tileActionLink, { color: '#4F46E5' }]}>Open Directory ›</Text>
                    </AnimatedPressableCard>

                    {/* Tile 6: Unified Faculty, Payslips & Leaves */}
                    <AnimatedPressableCard
                      containerStyle={{ width: '48%' }}
                      style={[styles.gridTile, { width: '100%' }]}
                      onPress={() => {
                        setFacultySubTab('directory');
                        setTeacherTab('teachers_mgmt');
                      }}
                      activeOpacity={0.8}
                    >
                      <View style={[styles.tileIconContainer, { backgroundColor: '#F3E8FF' }]}>
                        <FacultyTieIcon size={26} color="#7C3AED" />
                      </View>
                      <View style={styles.tilePillRow}>
                        <Text style={styles.tileBadgePurple}>
                          {teachersList.length} Active{teacherData?.is_payroll_admin ? ' • Payroll' : ''}
                        </Text>
                      </View>
                      <Text style={styles.tileTitle}>Faculty & Payslips</Text>
                      <Text style={styles.tileSubtitle}>Teachers, salary, leaves & payslips</Text>
                      <Text style={[styles.tileActionLink, { color: '#7C3AED' }]}>Manage Faculty ›</Text>
                    </AnimatedPressableCard>

                    {/* Tile 6B: Leave Applied & Annual Record */}
                    <AnimatedPressableCard
                      containerStyle={{ width: '48%' }}
                      style={[styles.gridTile, { width: '100%' }]}
                      onPress={() => {
                        setFacultySubTab('leaves');
                        setTeacherTab('teachers_mgmt');
                      }}
                      activeOpacity={0.8}
                    >
                      <View style={[styles.tileIconContainer, { backgroundColor: '#FEF3C7' }]}>
                        <CalendarBadgeIcon size={24} color="#D97706" />
                      </View>
                      <View style={styles.tilePillRow}>
                        <Text style={styles.tileBadgeAmber}>
                          {teacherData?.is_payroll_admin
                            ? `${teachersList.reduce((acc, ft) => acc + (ft.leave_summary?.pending_count || 0), 0)} Pending`
                            : 'Yearly Log'}
                        </Text>
                      </View>
                      <Text style={styles.tileTitle}>Leave Tracker</Text>
                      <Text style={styles.tileSubtitle}>
                        {teacherData?.is_payroll_admin ? 'Approve leaves & yearly record' : 'Apply leave & annual count'}
                      </Text>
                      <Text style={[styles.tileActionLink, { color: '#D97706' }]}>Open Leaves ›</Text>
                    </AnimatedPressableCard>

                    {/* Tile 7: Course Billing (Admin or Assigned Faculty Only) */}
                    {(teacherData?.is_payroll_admin || teacherData?.can_access_billing) && (
                    <AnimatedPressableCard
                      containerStyle={{ width: '48%' }}
                      style={[styles.gridTile, { width: '100%' }]}
                      onPress={() => setTeacherTab('billing_mgmt')}
                      activeOpacity={0.8}
                    >
                      <View style={[styles.tileIconContainer, { backgroundColor: '#EEF2FF' }]}>
                        <BillingReceiptIcon size={24} color="#4F46E5" />
                      </View>
                      <View style={styles.tilePillRow}>
                        <Text style={styles.tileBadgeBlue}>Monthly & Inst.</Text>
                      </View>
                      <Text style={styles.tileTitle}>Course Billing</Text>
                      <Text style={styles.tileSubtitle}>Monthly & installment billing</Text>
                      <Text style={[styles.tileActionLink, { color: '#4F46E5' }]}>Manage Billing ›</Text>
                    </AnimatedPressableCard>
                    )}

                    {/* Tile 9: Company & Marketing Expenses (Admin or Assigned Faculty Only) */}
                    {(teacherData?.is_payroll_admin || teacherData?.can_access_expenses) && (
                    <AnimatedPressableCard
                      containerStyle={{ width: '48%' }}
                      style={[styles.gridTile, { width: '100%' }]}
                      onPress={() => setTeacherTab('expenses_mgmt')}
                      activeOpacity={0.8}
                    >
                      <View style={[styles.tileIconContainer, { backgroundColor: '#FCE7F3' }]}>
                        <ExpenseChartIcon size={24} color="#DB2777" />
                      </View>
                      <View style={styles.tilePillRow}>
                        <Text style={[styles.tileBadgeBlue, { color: '#BE185D', backgroundColor: '#FCE7F3' }]}>Month-Wise</Text>
                      </View>
                      <Text style={styles.tileTitle}>Expenses</Text>
                      <Text style={styles.tileSubtitle}>Company & marketing monthly split</Text>
                      <Text style={[styles.tileActionLink, { color: '#DB2777' }]}>Track Spend ›</Text>
                    </AnimatedPressableCard>
                    )}

                    {/* Tile 10: Enquiries & Leads (Admin or Assigned Faculty Only) */}
                    {(teacherData?.is_payroll_admin || teacherData?.can_access_enquiries) && (
                    <AnimatedPressableCard
                      containerStyle={{ width: '48%' }}
                      style={[styles.gridTile, { width: '100%' }]}
                      onPress={() => setTeacherTab('enquiries_mgmt')}
                      activeOpacity={0.8}
                    >
                      <View style={[styles.tileIconContainer, { backgroundColor: '#E0F2FE' }]}>
                        <MegaphoneNoticeIcon size={24} color="#0284C7" />
                      </View>
                      <View style={styles.tilePillRow}>
                        <Text style={styles.tileBadgeBlue}>CRM Leads</Text>
                      </View>
                      <Text style={styles.tileTitle}>Enquiries</Text>
                      <Text style={styles.tileSubtitle}>Calls, walk-ins & follow-ups</Text>
                      <Text style={[styles.tileActionLink, { color: '#0284C7' }]}>Track Leads ›</Text>
                    </AnimatedPressableCard>
                    )}

                    {/* Tile 11: Live Biometric Feed */}
                    <AnimatedPressableCard
                      containerStyle={{ width: '100%' }}
                      style={[styles.gridTile, { width: '100%' }]}
                      onPress={() => setTeacherTab('live_feed')}
                      activeOpacity={0.8}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
                          <View style={[styles.tileIconContainer, { backgroundColor: '#DCFCE7', marginBottom: 0, marginRight: 12 }]}>
                            <LivePulseIcon size={24} color="#059669" />
                          </View>
                          <View style={{ flex: 1 }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 2 }}>
                              <Text style={styles.tileTitle}>Live Biometric Feed</Text>
                              <LivePulseBadge color="#10B981" size={6} />
                              <Text style={styles.tileBadgeGreen}>LIVE 5s</Text>
                            </View>
                            <Text style={[styles.tileSubtitle, { minHeight: 0 }]}>
                              Real-time gate punch logs & status
                            </Text>
                          </View>
                        </View>
                        <Text style={[styles.tileActionLink, { color: '#059669', marginTop: 0 }]}>View ›</Text>
                      </View>
                    </AnimatedPressableCard>
                  </View>

                  {/* Recent Punches Preview */}
                  {livePunches.length > 0 && (
                    <View style={{ marginTop: 18 }}>
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                        <Text style={styles.sectionHeading}>Recent Biometric Scans</Text>
                        <TouchableOpacity onPress={() => setTeacherTab('live_feed')}>
                          <Text style={{ fontSize: 12, fontWeight: '700', color: '#4F46E5' }}>See All ({livePunches.length}) ›</Text>
                        </TouchableOpacity>
                      </View>
                      {livePunches.slice(0, 3).map((p) => {
                        const isEntry = p.punch_type === 'ENTRY';
                        let timeText = '--:--';
                        if (p.punch_time) {
                          const d = new Date(p.punch_time);
                          if (!isNaN(d.getTime())) {
                            const todayStr = new Date().toDateString();
                            const yest = new Date();
                            yest.setDate(yest.getDate() - 1);
                            const dateLabel = d.toDateString() === todayStr
                              ? 'Today'
                              : d.toDateString() === yest.toDateString()
                              ? 'Yesterday'
                              : d.toLocaleDateString([], { month: 'short', day: 'numeric' });
                            const tStr = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                            timeText = `${dateLabel}, ${tStr}`;
                          }
                        }
                        return (
                          <TouchableOpacity
                            key={p.id}
                            activeOpacity={0.82}
                            onPress={() => setDetailSheetPunch(p)}
                            style={[styles.logCard, p.is_early_exit && styles.earlyExitCard]}
                          >
                            <PunchDirectionIcon isEntry={isEntry} size={20} />
                            <View style={styles.logInfo}>
                              <View style={styles.logRow}>
                                <Text style={[styles.logTime, { fontSize: 14, flex: 1, marginRight: 6 }]} numberOfLines={1}>
                                  {p.student_name || `Student #${p.student_id}`}
                                </Text>
                                <Text style={{ fontSize: 11, fontWeight: '700', color: '#64748B' }}>{timeText}</Text>
                              </View>
                              <Text style={styles.deviceLabel}>
                                ID #{p.student_id} • {p.device_name || 'Biometric Gate'} • Tap ›
                                {p.is_early_exit && p.reason ? ` • Early Exit: ${p.reason}` : ''}
                              </Text>
                            </View>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  )}
                </ScrollView>
                );
              })()}

              {/* ================= TEACHER TAB: LIVE BIOMETRIC FEED ================= */}
              {teacherTab === 'live_feed' && (() => {
                const todayDateStr = new Date().toDateString();
                const yestDate = new Date();
                yestDate.setDate(yestDate.getDate() - 1);
                const yestDateStr = yestDate.toDateString();

                const q = debouncedLiveFeedSearch.trim().toLowerCase();
                const filteredPunches = livePunches.filter((l) => {
                  if (liveFeedFilter === 'TODAY') {
                    if (!l.punch_time || new Date(l.punch_time).toDateString() !== todayDateStr) return false;
                  } else if (liveFeedFilter === 'ENTRY') {
                    if (l.punch_type !== 'ENTRY') return false;
                  } else if (liveFeedFilter === 'EXIT') {
                    if (l.punch_type !== 'EXIT') return false;
                  } else if (liveFeedFilter === 'EARLY_EXIT') {
                    if (!l.is_early_exit) return false;
                  }
                  if (q) {
                    const nameMatch = (l.student_name || '').toLowerCase().includes(q);
                    const idMatch = (l.student_id || '').toLowerCase().includes(q);
                    if (!nameMatch && !idMatch) return false;
                  }
                  return true;
                });

                return (
                <ScrollView
                  contentContainerStyle={[styles.listContent, { paddingBottom: 120 }]}
                  refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#4F46E5']} />}
                  keyboardShouldPersistTaps="handled"
                >
                  <View style={[styles.liveStatusBar, { paddingHorizontal: 0, marginTop: 6, marginBottom: 8 }]}>
                    <View style={styles.liveIndicatorRow}>
                      <LivePulseBadge color="#10B981" size={8} style={{ marginRight: 6 }} />
                      <Text style={styles.liveIndicatorText}>LIVE BIOMETRIC STREAM (5s SYNC)</Text>
                    </View>
                    <TouchableOpacity
                      style={styles.refreshBtn}
                      onPress={() => fetchLivePunches(instituteCode)}
                    >
                      <SyncCycleIcon size={12} color="#4F46E5" />
                      <Text style={styles.refreshBtnText}>Refresh</Text>
                    </TouchableOpacity>
                  </View>

                  {/* Search & Filter Pills */}
                  <View style={[styles.searchBoxWrapper, { marginBottom: 10 }]}>
                    <SearchMagnifierIcon size={14} color="#64748B" />
                    <TextInput
                      style={styles.searchBoxInput}
                      placeholder="Filter by student name or ID..."
                      placeholderTextColor="#94A3B8"
                      value={liveFeedSearch}
                      onChangeText={setLiveFeedSearch}
                    />
                    {liveFeedSearch ? (
                      <TouchableOpacity onPress={() => setLiveFeedSearch('')}>
                        <CloseIcon size={14} color="#94A3B8" />
                      </TouchableOpacity>
                    ) : null}
                  </View>

                  <AnimatedSegmentedPill
                    value={liveFeedFilter}
                    onChange={setLiveFeedFilter}
                    options={[
                      { key: 'ALL', label: `All (${livePunches.length})` },
                      { key: 'TODAY', label: 'Today' },
                      { key: 'ENTRY', label: 'IN' },
                      { key: 'EXIT', label: 'OUT' },
                      { key: 'EARLY_EXIT', label: 'Early' },
                    ]}
                  />

                  {filteredPunches.length === 0 ? (
                    <View style={styles.emptyState}>
                      <EmptyAttendanceGraphic size={56} />
                      <Text style={styles.emptyTitle}>No Matching Punches</Text>
                      <Text style={styles.emptyDesc}>
                        {livePunches.length === 0
                          ? 'Waiting for student scans from your institute terminal.'
                          : 'Try switching the filter or clearing your search.'}
                      </Text>
                    </View>
                  ) : (
                    filteredPunches.map((l, idx) => {
                      const isEntry = l.punch_type === 'ENTRY';
                      const isEarly = !!l.is_early_exit;
                      const isRegistered = l.is_registered !== false && !(l.student_name || '').startsWith('Student #');

                      let timeStr = '--:--';
                      let shortDate = '';
                      let dateHeaderTitle = null;
                      try {
                        if (l.punch_time) {
                          const d = new Date(l.punch_time);
                          if (!isNaN(d.getTime())) {
                            timeStr = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
                            const curKey = d.toDateString();
                            shortDate = curKey === todayDateStr
                              ? 'Today'
                              : curKey === yestDateStr
                              ? 'Yesterday'
                              : d.toLocaleDateString([], { month: 'short', day: 'numeric' });

                            const prev = idx > 0 ? filteredPunches[idx - 1] : null;
                            const prevKey = prev?.punch_time ? new Date(prev.punch_time).toDateString() : null;
                            if (curKey !== prevKey) {
                              const formattedDate = d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
                              if (curKey === todayDateStr) dateHeaderTitle = `Today • ${formattedDate}`;
                              else if (curKey === yestDateStr) dateHeaderTitle = `Yesterday • ${formattedDate}`;
                              else dateHeaderTitle = formattedDate;
                            }
                          }
                        }
                      } catch (e) {}

                      return (
                        <View key={`${l.id}-${l.punch_time}`}>
                          {dateHeaderTitle && (
                            <View style={styles.dateHeaderContainer}>
                              <CalendarBadgeIcon size={14} color="#4338CA" />
                              <Text style={styles.dateHeaderText}>{dateHeaderTitle}</Text>
                            </View>
                          )}
                          <TouchableOpacity
                            activeOpacity={0.82}
                            onPress={() => setDetailSheetPunch(l)}
                            style={[styles.logCard, isEarly && styles.earlyExitCard]}
                          >
                            <PunchDirectionIcon isEntry={isEntry} size={22} />
                            <View style={styles.logInfo}>
                              <View style={styles.logRow}>
                                <View style={{ flex: 1, marginRight: 8, flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                  <Text style={styles.logTime} numberOfLines={1}>
                                    {l.student_name || `Student #${l.student_id}`}
                                  </Text>
                                  {!isRegistered && (
                                    <TouchableOpacity
                                      style={styles.unenrolledEnrollPill}
                                      onPress={() => {
                                        setEditingStudentId(null);
                                        setStIdInput(String(l.student_id || ''));
                                        setStNameInput('');
                                        setStGradeInput('');
                                        setStParentNameInput('');
                                        setStParentPhoneInput('');
                                        setShowStudentForm(true);
                                        setTeacherTab('students_mgmt');
                                      }}
                                      activeOpacity={0.75}
                                    >
                                      <Text style={styles.unenrolledEnrollPillText}>+ Enroll</Text>
                                    </TouchableOpacity>
                                  )}
                                </View>
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                                  {isEarly && (
                                    <View style={styles.badgeEarlyExit}>
                                      <Text style={styles.badgeTextEarlyExit}>EARLY EXIT</Text>
                                    </View>
                                  )}
                                  <View style={[styles.badge, isEntry ? styles.badgeEntry : styles.badgeExit]}>
                                    <Text style={[styles.badgeText, isEntry ? styles.badgeTextEntry : styles.badgeTextExit]}>
                                      {l.punch_type}
                                    </Text>
                                  </View>
                                </View>
                              </View>

                              {isEarly && l.reason ? (
                                <View style={styles.earlyReasonBox}>
                                  <Text style={styles.earlyReasonLabel}>Reason: </Text>
                                  <Text style={styles.earlyReasonText}>{l.reason}</Text>
                                </View>
                              ) : null}

                              <View style={[styles.logSubRow, { justifyContent: 'space-between' }]}>
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, flex: 1 }}>
                                  <ScannerTargetIcon size={12} color="#64748B" />
                                  <Text style={styles.deviceLabel} numberOfLines={1}>
                                    ID #{l.student_id} • {l.device_name || 'Biometric Gate'}
                                  </Text>
                                </View>
                                <Text style={{ fontSize: 11, fontWeight: '700', color: '#64748B' }}>
                                  {shortDate ? `${shortDate}, ${timeStr}` : timeStr}
                                </Text>
                              </View>
                            </View>
                          </TouchableOpacity>
                        </View>
                      );
                    })
                  )}
                  {(livePunches.length > 0 || livePunchesPage > 1) && (
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 12, paddingTop: 10, borderTopWidth: 1, borderColor: '#E2E8F0', gap: 6 }}>
                      <Text style={{ fontSize: 11, fontWeight: '700', color: '#475569', flex: 1 }}>
                        Page {livePunchesMeta.page || livePunchesPage} / {livePunchesMeta.total_pages || 1}
                        {livePunchesMeta.total ? ` (${livePunchesMeta.total})` : ''}
                      </Text>
                      {livePunchesPage > 1 && (
                        <TouchableOpacity
                          style={[styles.cardActionBtn, { flex: 0, paddingHorizontal: 10, paddingVertical: 7, backgroundColor: '#ECFDF5', borderColor: '#A7F3D0' }]}
                          onPress={() => {
                            livePunchesPageRef.current = 1;
                            setLivePunchesPage(1);
                            fetchLivePunches(instituteCode, 1);
                          }}
                        >
                          <Text style={[styles.cardActionBtnText, { color: '#047857' }]}>Live P1</Text>
                        </TouchableOpacity>
                      )}
                      <TouchableOpacity
                        style={[styles.cardActionBtn, styles.cardActionBtnBlue, { flex: 0, paddingHorizontal: 11, paddingVertical: 7, opacity: (livePunchesMeta.has_prev || livePunchesPage > 1) ? 1 : 0.4 }]}
                        disabled={!(livePunchesMeta.has_prev || livePunchesPage > 1)}
                        onPress={() => {
                          const prev = Math.max(1, livePunchesPage - 1);
                          livePunchesPageRef.current = prev;
                          setLivePunchesPage(prev);
                          fetchLivePunches(instituteCode, prev);
                        }}
                      >
                        <Text style={[styles.cardActionBtnText, { color: '#0284C7' }]}>‹ Newer</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.cardActionBtn, styles.cardActionBtnIndigo, { flex: 0, paddingHorizontal: 11, paddingVertical: 7, opacity: livePunchesMeta.has_next ? 1 : 0.4 }]}
                        disabled={!livePunchesMeta.has_next}
                        onPress={() => {
                          const next = livePunchesPage + 1;
                          livePunchesPageRef.current = next;
                          setLivePunchesPage(next);
                          fetchLivePunches(instituteCode, next);
                        }}
                      >
                        <Text style={[styles.cardActionBtnText, { color: '#4338CA' }]}>Older ›</Text>
                      </TouchableOpacity>
                    </View>
                  )}
                </ScrollView>
                );
              })()}

              {/* ================= TEACHER TAB: UNIFIED STUDENTS & BATCHES ================= */}
              {(teacherTab === 'students_mgmt' || teacherTab === 'classes_mgmt') && (() => {
                const activeStSub = teacherTab === 'classes_mgmt' ? 'classes' : studentsSubTab;
                const q = debouncedStudentSearch.trim().toLowerCase();
                const classFilterClean = (studentClassFilter || 'All').trim().toLowerCase();
                const filteredStudents = allStudents.filter((s) => {
                  const classOk =
                    classFilterClean === 'all' ||
                    (s.grade || '').trim().toLowerCase() === classFilterClean;
                  if (!classOk) return false;
                  if (!q) return true;
                  return (
                    (s.name || '').toLowerCase().includes(q) ||
                    (s.student_id || '').toLowerCase().includes(q) ||
                    (s.parent_phone || '').toLowerCase().includes(q) ||
                    (s.grade || '').toLowerCase().includes(q)
                  );
                });

                return (
                <View style={{ flex: 1 }}>
                  <View style={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: 4 }}>
                    <AnimatedSegmentedPill
                      options={[
                        { key: 'directory', label: `Students (${allStudents.length})` },
                        { key: 'classes', label: `Classes / Batches (${instituteClasses.length})` },
                      ]}
                      value={activeStSub}
                      onChange={(val) => {
                        if (teacherTab === 'classes_mgmt') setTeacherTab('students_mgmt');
                        setStudentsSubTab(val);
                      }}
                    />
                  </View>

                  {activeStSub === 'classes' ? (
                    <ClassManagementScreen
                      serverUrl={SERVER_URL}
                      instituteCode={instituteCode}
                      classesList={instituteClasses}
                      allStudents={allStudents}
                      onClassesChanged={async () => {
                        const c = instituteCode.trim().toLowerCase();
                        await Promise.all([
                          fetchInstituteClasses(c),
                          fetchInstituteStudents(c),
                          fetchAnnouncements(c),
                          fetchTimetable(c),
                          fetchTeacherTests(c),
                        ]);
                      }}
                    />
                  ) : (
                <ScrollView
                  ref={studentsScrollRef}
                  contentContainerStyle={[
                    styles.listContent,
                    { paddingBottom: keyboardVisible ? Math.max(keyboardHeight + 120, 420) : 140 },
                  ]}
                  keyboardShouldPersistTaps="handled"
                  refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#4F46E5']} />}
                >
                  {/* Toggle / Enroll Student Card */}
                  <View style={styles.formCard}>
                    <TouchableOpacity
                      style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
                      onPress={() => {
                        if (showStudentForm && editingStudentId) {
                          resetStudentForm();
                        } else {
                          setShowStudentForm(!showStudentForm);
                        }
                      }}
                      activeOpacity={0.75}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
                        <UsersDirectoryIcon size={20} color="#4F46E5" />
                        <Text style={[styles.formCardTitle, { marginLeft: 8, marginBottom: 0 }]}>
                          {editingStudentId ? `Edit Student #${editingStudentId}` : 'Enroll Student & Parent'}
                        </Text>
                      </View>
                      <View style={styles.toggleFormPill}>
                        <Text style={styles.toggleFormPillText}>
                          {showStudentForm ? 'Hide' : '+ Enroll'}
                        </Text>
                      </View>
                    </TouchableOpacity>

                    {showStudentForm && (
                      <View style={{ marginTop: 12 }}>
                        <Text style={styles.formCardDesc}>
                          Matches biometric scanner employee ID with parent mobile for app login and push alerts.
                        </Text>

                        <Text style={styles.formLabel}>BIOMETRIC SCANNER ID *</Text>
                        <TextInput
                          style={[styles.textInputFull, editingStudentId && { backgroundColor: '#EEF2FF', color: '#4338CA' }]}
                          placeholder="e.g. 101 or 110"
                          editable={!editingStudentId}
                          value={stIdInput}
                          onChangeText={setStIdInput}
                        />

                        <Text style={[styles.formLabel, { marginTop: 10 }]}>STUDENT FULL NAME *</Text>
                        <TextInput
                          style={styles.textInputFull}
                          placeholder="e.g. Rahul Sharma"
                          value={stNameInput}
                          onChangeText={setStNameInput}
                        />

                        {instituteClasses.length === 0 && (
                          <TouchableOpacity
                            style={{
                              backgroundColor: '#FEF3C7',
                              borderWidth: 1,
                              borderColor: '#FDE68A',
                              borderRadius: 10,
                              padding: 10,
                              marginTop: 10,
                            }}
                            onPress={() => setTeacherTab('classes_mgmt')}
                            activeOpacity={0.8}
                          >
                            <Text style={{ fontSize: 12, fontWeight: '700', color: '#92400E' }}>
                              No Classes / Batches found yet. Tap here to create Class 11, Class 12, etc. first ›
                            </Text>
                          </TouchableOpacity>
                        )}

                        <View style={{ marginTop: 10 }}>
                          <DropdownPicker
                            label="CLASS / BATCH *"
                            value={stGradeInput}
                            options={getClassDropdownOptions({ includeAll: false, ensureValue: stGradeInput })}
                            onSelect={setStGradeInput}
                            placeholder="Select Class / Batch..."
                            searchable={instituteClasses.length > 6}
                          />
                        </View>

                        <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.formLabel}>PARENT NAME</Text>
                            <TextInput
                              style={styles.textInputFull}
                              placeholder="e.g. Rajesh Sharma"
                              value={stParentNameInput}
                              onChangeText={setStParentNameInput}
                            />
                          </View>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.formLabel}>PARENT MOBILE *</Text>
                            <TextInput
                              style={styles.textInputFull}
                              placeholder="9876543210"
                              keyboardType="phone-pad"
                              maxLength={10}
                              value={stParentPhoneInput}
                              onChangeText={setStParentPhoneInput}
                            />
                          </View>
                        </View>

                        <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
                          {editingStudentId && (
                            <TouchableOpacity
                              style={[styles.secondaryCancelBtn, { flex: 1 }]}
                              onPress={resetStudentForm}
                            >
                              <Text style={styles.secondaryCancelBtnText}>Cancel</Text>
                            </TouchableOpacity>
                          )}
                          <TouchableOpacity
                            style={[styles.submitActionBtn, { flex: 2, marginTop: 0 }]}
                            onPress={handleSaveStudent}
                            disabled={studentSubmitting}
                          >
                            {studentSubmitting ? (
                              <ActivityIndicator color="#FFFFFF" />
                            ) : (
                              <Text style={styles.submitActionBtnText}>
                                {editingStudentId ? 'Update Student Record' : 'Save Student Record'}
                              </Text>
                            )}
                          </TouchableOpacity>
                        </View>
                      </View>
                    )}
                  </View>

                  {/* Class Filter Dropdown */}
                  <DropdownPicker
                    label="FILTER BY CLASS / BATCH"
                    value={studentClassFilter}
                    options={getClassDropdownOptions({ includeAll: true })}
                    onSelect={setStudentClassFilter}
                    placeholder="All Classes (Institute-Wide)"
                    searchable={instituteClasses.length > 6}
                  />

                  {/* Search Box */}
                  <View style={styles.searchBoxWrapper}>
                    <SearchMagnifierIcon size={15} color="#64748B" />
                    <TextInput
                      style={styles.searchBoxInput}
                      placeholder="Search by name, ID, grade, or phone..."
                      placeholderTextColor="#94A3B8"
                      value={studentSearch}
                      onChangeText={setStudentSearch}
                    />
                    {studentSearch ? (
                      <TouchableOpacity onPress={() => setStudentSearch('')}>
                        <CloseIcon size={14} color="#94A3B8" />
                      </TouchableOpacity>
                    ) : null}
                  </View>

                  <Text style={[styles.sectionHeading, { marginBottom: 8 }]}>
                    Enrolled Students ({filteredStudents.length})
                  </Text>

                  {filteredStudents.length === 0 ? (
                    <View style={styles.emptyState}>
                      <Text style={styles.emptyTitle}>No Students Found</Text>
                      <Text style={styles.emptyDesc}>Enroll students above or adjust your search filter.</Text>
                    </View>
                  ) : (
                    filteredStudents.map((s) => {
                      const isConnected = !!(s.app_connected || s.parent_fcm_token);
                      const hasPush = !!s.parent_fcm_token;
                      return (
                        <View key={s.student_id} style={styles.directoryCard}>
                          <View style={styles.directoryCardTop}>
                            <View style={{ flex: 1, marginRight: 8 }}>
                              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                <Text style={styles.directoryTitle}>{s.name}</Text>
                                <View style={styles.idPill}>
                                  <Text style={styles.idPillText}>#{s.student_id}</Text>
                                </View>
                              </View>
                              <Text style={styles.directorySub}>
                                {s.grade || 'General'} • Parent: {s.parent_name || 'Parent'} ({s.parent_phone})
                                {isConnected && !hasPush ? ' • Push off' : ''}
                              </Text>
                            </View>
                            <View style={[styles.appStatusPill, isConnected ? styles.appStatusConnected : styles.appStatusPending]}>
                              <Text style={[styles.appStatusText, isConnected ? styles.appStatusConnectedText : styles.appStatusPendingText]}>
                                {isConnected ? 'Connected' : 'Pending'}
                              </Text>
                            </View>
                          </View>

                          <View style={styles.cardActionRow}>
                            <TouchableOpacity
                              style={[styles.cardActionBtn, styles.cardActionBtnIndigo]}
                              onPress={() => handleOpenStudentGrowth(s)}
                              activeOpacity={0.75}
                            >
                              <AnalyticsTrendIcon size={13} color="#4338CA" />
                              <Text style={[styles.cardActionBtnText, { color: '#4338CA' }]}>Growth</Text>
                            </TouchableOpacity>

                            <TouchableOpacity
                              style={[styles.cardActionBtn, styles.cardActionBtnBlue]}
                              onPress={() => handleStartEditStudent(s)}
                              activeOpacity={0.75}
                            >
                              <EditPencilIcon size={13} color="#0284C7" />
                              <Text style={[styles.cardActionBtnText, { color: '#0284C7' }]}>Edit</Text>
                            </TouchableOpacity>

                            <TouchableOpacity
                              style={[styles.cardActionBtn, styles.cardActionBtnRed]}
                              onPress={() => handleDeleteStudent(s.student_id, s.name)}
                              activeOpacity={0.75}
                            >
                              <TrashDeleteIcon size={13} color="#DC2626" />
                              <Text style={[styles.cardActionBtnText, { color: '#DC2626' }]}>Delete</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      );
                    })
                  )}
                </ScrollView>
                  )}
                </View>
                );
              })()}

              {/* ================= TEACHER TAB: UNIFIED FACULTY & PAYSLIPS ================= */}
              {(teacherTab === 'teachers_mgmt' || teacherTab === 'payroll_mgmt') && (() => {
                const activeFacSub = teacherTab === 'payroll_mgmt' ? 'payslips' : facultySubTab;
                return (
                <View style={{ flex: 1 }}>
                  <View style={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: 4 }}>
                    <AnimatedSegmentedPill
                      options={[
                        { key: 'directory', label: `Faculty (${teachersList.length})` },
                        { key: 'payslips', label: 'Payslips' },
                        {
                          key: 'leaves',
                          label: teacherData?.is_payroll_admin
                            ? `Leaves (${teachersList.reduce((acc, ft) => acc + (ft.leave_summary?.pending_count || 0), 0)})`
                            : 'Leaves',
                        },
                      ]}
                      value={activeFacSub}
                      onChange={(val) => {
                        if (teacherTab === 'payroll_mgmt') setTeacherTab('teachers_mgmt');
                        setFacultySubTab(val);
                      }}
                    />
                  </View>

                  {activeFacSub === 'leaves' ? (
                    <TeacherLeavesScreen
                      serverUrl={SERVER_URL}
                      instituteCode={instituteCode}
                      teacherToken={teacherSessionToken}
                      teacherData={teacherData}
                      teachersList={teachersList}
                      onLeavesUpdated={() => fetchTeachersList(instituteCode)}
                      onAuthInvalid={handleLogout}
                    />
                  ) : activeFacSub === 'payslips' ? (
                    <TeacherPayrollScreen
                      serverUrl={SERVER_URL}
                      instituteCode={instituteCode}
                      instituteName={instituteMeta?.name || instituteCode.toUpperCase()}
                      instituteMeta={instituteMeta}
                      teacherToken={teacherSessionToken}
                      teachersList={teachersList}
                      onEditBranding={() => {
                        setBrandingFirstTimePrompt(false);
                        setBrandingModalVisible(true);
                      }}
                      onAuthInvalid={handleLogout}
                    />
                  ) : (
                <ScrollView
                  ref={teachersScrollRef}
                  contentContainerStyle={[
                    styles.listContent,
                    { paddingBottom: keyboardVisible ? Math.max(keyboardHeight + 120, 420) : 140 },
                  ]}
                  keyboardShouldPersistTaps="handled"
                  refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#4F46E5']} />}
                >
                  {teacherData?.is_payroll_admin ? (
                  <View style={styles.formCard}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                        <FacultyTieIcon size={20} color="#7C3AED" />
                        <Text style={[styles.formCardTitle, { marginLeft: 8, marginBottom: 0 }]}>
                          {editingTeacherId ? 'Edit Faculty & Salary' : 'Add Faculty Member'}
                        </Text>
                      </View>
                      {editingTeacherId && (
                        <TouchableOpacity onPress={resetTeacherForm}>
                          <Text style={{ fontSize: 12, fontWeight: '800', color: '#64748B' }}>Cancel Edit</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                    <Text style={styles.formCardDesc}>
                      Payroll Admin only: add faculty details, biometric ID (for punch alerts), address proof &amp; predefined salary.
                    </Text>

                    <Text style={styles.formLabel}>TEACHER FULL NAME *</Text>
                    <TextInput
                      style={styles.textInputFull}
                      placeholder="e.g. Dr. Verma / Kunal Sir"
                      value={teacherNameInput}
                      onChangeText={setTeacherNameInput}
                    />

                    <Text style={[styles.formLabel, { marginTop: 10 }]}>MOBILE NUMBER * (TEACHER LOGIN)</Text>
                    <TextInput
                      style={styles.textInputFull}
                      placeholder="e.g. 9832041529"
                      keyboardType="phone-pad"
                      maxLength={10}
                      value={teacherPhoneInput}
                      onChangeText={setTeacherPhoneInput}
                    />

                    <Text style={[styles.formLabel, { marginTop: 10 }]}>SUBJECT / DEPARTMENT</Text>
                    <TextInput
                      style={styles.textInputFull}
                      placeholder="e.g. Chemistry & Science"
                      value={teacherSubjectInput}
                      onChangeText={setTeacherSubjectInput}
                    />

                    <Text style={[styles.formLabel, { marginTop: 10 }]}>BIOMETRIC / TERMINAL ID (FOR PUSH ALERTS)</Text>
                    <TextInput
                      style={styles.textInputFull}
                      placeholder="e.g. 201 or T101 (optional)"
                      value={teacherBiometricIdInput}
                      onChangeText={setTeacherBiometricIdInput}
                    />

                    <Text style={[styles.formLabel, { marginTop: 10 }]}>FULL ADDRESS</Text>
                    <TextInput
                      style={[styles.textInputFull, { minHeight: 56, textAlignVertical: 'top' }]}
                      multiline
                      placeholder="House / Street / City / PIN Code"
                      value={teacherAddressInput}
                      onChangeText={setTeacherAddressInput}
                    />

                    <TouchableOpacity
                      style={[styles.cardActionBtn, { marginTop: 10, backgroundColor: '#F3E8FF', borderColor: '#D8B4FE', flex: 0, paddingVertical: 10 }]}
                      onPress={async () => {
                        const doc = await pickMediaFileBase64('Address Proof');
                        if (doc) setTeacherAddressDoc(doc);
                      }}
                    >
                      <Text style={[styles.cardActionBtnText, { color: '#6D28D9' }]}>
                        {teacherAddressDoc ? `Attached: ${teacherAddressDoc.fileName}` : 'Upload Address Proof / Aadhaar Image'}
                      </Text>
                    </TouchableOpacity>

                    <View style={{ marginTop: 12, padding: 10, borderRadius: 12, backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0' }}>
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 }}>
                        <Text style={[styles.formLabel, { marginBottom: 0 }]}>PREDEFINED SALARY STRUCTURE</Text>
                        <Text style={{ fontSize: 11, fontWeight: '900', color: '#059669' }}>
                          Net: ₹{Math.max(0, (parseFloat(teacherBasicInput) || 0) + (parseFloat(teacherHraInput) || 0) + (parseFloat(teacherAllowInput) || 0) - (parseFloat(teacherTdsInput) || 0) - (parseFloat(teacherOtherDedInput) || 0)).toLocaleString()}
                        </Text>
                      </View>
                      <View style={{ flexDirection: 'row', gap: 8 }}>
                        <View style={{ flex: 1 }}>
                          <Text style={{ fontSize: 10, fontWeight: '700', color: '#64748B' }}>BASIC (₹)</Text>
                          <TextInput style={styles.textInputFull} keyboardType="numeric" value={teacherBasicInput} onChangeText={setTeacherBasicInput} />
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={{ fontSize: 10, fontWeight: '700', color: '#64748B' }}>HRA (₹)</Text>
                          <TextInput style={styles.textInputFull} keyboardType="numeric" value={teacherHraInput} onChangeText={setTeacherHraInput} />
                        </View>
                      </View>
                      <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
                        <View style={{ flex: 1 }}>
                          <Text style={{ fontSize: 10, fontWeight: '700', color: '#64748B' }}>ALLOWANCES (₹)</Text>
                          <TextInput style={styles.textInputFull} keyboardType="numeric" value={teacherAllowInput} onChangeText={setTeacherAllowInput} />
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={{ fontSize: 10, fontWeight: '700', color: '#64748B' }}>TDS (₹)</Text>
                          <TextInput style={styles.textInputFull} keyboardType="numeric" value={teacherTdsInput} onChangeText={setTeacherTdsInput} />
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={{ fontSize: 10, fontWeight: '700', color: '#64748B' }}>OTHER DED. (₹)</Text>
                          <TextInput style={styles.textInputFull} keyboardType="numeric" value={teacherOtherDedInput} onChangeText={setTeacherOtherDedInput} />
                        </View>
                      </View>
                    </View>

                    <View style={{ marginTop: 12, padding: 10, borderRadius: 12, backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0' }}>
                      <Text style={[styles.formLabel, { marginBottom: 4 }]}>ASSIGN MODULE ACCESS (FACULTY PERMISSIONS)</Text>
                      <Text style={{ fontSize: 11, color: '#64748B', marginBottom: 8 }}>
                        Hidden from regular faculty by default. Assign only if Admin wants this teacher to access them:
                      </Text>
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                        {[
                          { label: 'Course Billing', val: teacherCanBilling, set: setTeacherCanBilling },
                          { label: 'Enquiries & Leads', val: teacherCanEnquiries, set: setTeacherCanEnquiries },
                          { label: 'Expenses', val: teacherCanExpenses, set: setTeacherCanExpenses },
                        ].map((perm) => (
                          <TouchableOpacity
                            key={perm.label}
                            onPress={() => perm.set((p) => !p)}
                            style={{
                              paddingHorizontal: 10,
                              paddingVertical: 7,
                              borderRadius: 10,
                              borderWidth: 1,
                              borderColor: perm.val ? '#4F46E5' : '#CBD5E1',
                              backgroundColor: perm.val ? '#EEF2FF' : '#FFFFFF',
                            }}
                          >
                            <Text style={{ fontSize: 11, fontWeight: '800', color: perm.val ? '#3730A3' : '#475569' }}>
                              {perm.val ? `✓ ${perm.label}` : `+ ${perm.label}`}
                            </Text>
                          </TouchableOpacity>
                        ))}
                      </View>
                    </View>

                    <TouchableOpacity
                      style={[styles.submitActionBtn, { backgroundColor: '#7C3AED' }]}
                      onPress={handleSaveTeacher}
                      disabled={teacherSubmitting}
                    >
                      {teacherSubmitting ? (
                        <ActivityIndicator color="#FFFFFF" />
                      ) : (
                        <Text style={styles.submitActionBtnText}>
                          {editingTeacherId ? 'Update Faculty & Salary' : '+ Add Faculty Member'}
                        </Text>
                      )}
                    </TouchableOpacity>
                  </View>
                  ) : (
                    <View style={[styles.formCard, { backgroundColor: '#FEF3C7', borderColor: '#FCD34D' }]}>
                      <Text style={{ fontSize: 13, fontWeight: '800', color: '#92400E', marginBottom: 4 }}>
                        Payroll Admin Access Only
                      </Text>
                      <Text style={{ fontSize: 12, color: '#78350F' }}>
                        Only the Super Admin-assigned Payroll Teacher can add, edit, or remove faculty profiles and biometric IDs.
                      </Text>
                    </View>
                  )}

                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 12, marginBottom: 8 }}>
                    <Text style={styles.sectionHeading}>Faculty Members ({teachersList.length})</Text>
                    <TouchableOpacity onPress={() => fetchTeachersList(instituteCode)}>
                      <Text style={{ fontSize: 12, fontWeight: '700', color: '#7C3AED' }}>Refresh</Text>
                    </TouchableOpacity>
                  </View>

                  {teachersList.length === 0 ? (
                    <View style={styles.emptyState}>
                      <Text style={styles.emptyTitle}>No Faculty Registered</Text>
                      <Text style={styles.emptyDesc}>Add teachers above so they can access the Teacher Portal.</Text>
                    </View>
                  ) : (
                    teachersList.map((t) => (
                      <View key={t.id} style={styles.directoryCard}>
                        <View style={styles.directoryCardTop}>
                          <View style={{ flex: 1, flexShrink: 1, marginRight: 10 }}>
                            <Text style={styles.directoryTitle}>{t.name || 'Faculty Member'}</Text>
                            <Text style={styles.directorySub}>
                              {t.phone} • {t.subject || 'All Subjects'}{t.biometric_id ? ` • Bio ID #${t.biometric_id}` : ''}
                            </Text>
                            {!!t.address && (
                              <Text style={{ fontSize: 11, color: '#475569', marginTop: 3 }}>
                                Address: {t.address}
                              </Text>
                            )}
                            {teacherData?.is_payroll_admin && t.salary_visible !== false && (
                              <Text style={{ fontSize: 11, fontWeight: '800', color: '#059669', marginTop: 3 }}>
                                Net Salary: ₹{Number(t.net_salary || 0).toLocaleString()} (Basic ₹{Number(t.basic_salary || 0).toLocaleString()} • HRA ₹{Number(t.hra || 0).toLocaleString()} • TDS ₹{Number(t.tds_deduction || 0).toLocaleString()})
                              </Text>
                            )}
                            {teacherData?.is_payroll_admin && (
                              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: 4 }}>
                                {t.can_access_billing && (
                                  <View style={{ backgroundColor: '#EEF2FF', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6 }}>
                                    <Text style={{ fontSize: 10, fontWeight: '800', color: '#4338CA' }}>Billing</Text>
                                  </View>
                                )}
                                {t.can_access_enquiries && (
                                  <View style={{ backgroundColor: '#E0F2FE', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6 }}>
                                    <Text style={{ fontSize: 10, fontWeight: '800', color: '#0369A1' }}>Enquiries</Text>
                                  </View>
                                )}
                                {t.can_access_expenses && (
                                  <View style={{ backgroundColor: '#FCE7F3', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6 }}>
                                    <Text style={{ fontSize: 10, fontWeight: '800', color: '#BE185D' }}>Expenses</Text>
                                  </View>
                                )}
                              </View>
                            )}
                            {/* Leave Applied Column / Summary (Admin sees all; Faculty sees own only) */}
                            {(teacherData?.is_payroll_admin || t.id === teacherData?.id) && (
                            <View style={{ marginTop: 6, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                              <View style={{ backgroundColor: '#F1F5F9', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6 }}>
                                <Text style={{ fontSize: 10, fontWeight: '800', color: '#334155' }}>
                                  Leaves ({t.leave_summary?.year || new Date().getFullYear()}): {t.leave_summary?.approved_days || 0}d ({t.leave_summary?.approved_count || 0})
                                </Text>
                              </View>
                              {(t.leave_summary?.pending_count || 0) > 0 && (
                                <TouchableOpacity
                                  onPress={() => setFacultySubTab('leaves')}
                                  style={{ backgroundColor: '#FEF3C7', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6 }}
                                >
                                  <Text style={{ fontSize: 10, fontWeight: '900', color: '#B45309' }}>
                                    Leave Applied: {t.leave_summary.pending_count} Pending ›
                                  </Text>
                                </TouchableOpacity>
                              )}
                            </View>
                            )}
                            {teacherData?.is_payroll_admin && t.has_address_doc && t.address_doc_url && (
                              <TouchableOpacity
                                style={{ marginTop: 4 }}
                                onPress={() =>
                                  openMaskedFile(
                                    t.address_doc_url,
                                    t.address_doc_name || `${t.name}_ID_Proof.pdf`,
                                    `${t.name} • Identification Proof`,
                                    { 'X-Teacher-Token': teacherSessionToken || '' }
                                  )
                                }
                              >
                                <Text style={{ fontSize: 11, fontWeight: '800', color: '#6D28D9' }}>View Identification Proof (Admin Only) ›</Text>
                              </TouchableOpacity>
                            )}
                          </View>
                          {teacherData?.is_payroll_admin ? (
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                              <TouchableOpacity
                                style={[styles.cardActionBtn, styles.cardActionBtnBlue, { flex: 0, paddingHorizontal: 10, paddingVertical: 6 }]}
                                onPress={() => startEditTeacher(t)}
                                activeOpacity={0.75}
                              >
                                <EditPencilIcon size={14} color="#0284C7" />
                              </TouchableOpacity>
                              <TouchableOpacity
                                style={[styles.cardActionBtn, styles.cardActionBtnRed, { flex: 0, paddingHorizontal: 10, paddingVertical: 6 }]}
                                onPress={() => handleDeleteTeacher(t)}
                                activeOpacity={0.75}
                              >
                                <TrashDeleteIcon size={14} color="#DC2626" />
                              </TouchableOpacity>
                            </View>
                          ) : (
                            <View style={[styles.appStatusPill, styles.appStatusConnected]}>
                              <Text style={[styles.appStatusText, styles.appStatusConnectedText]}>Active</Text>
                            </View>
                          )}
                        </View>
                      </View>
                    ))
                  )}
                </ScrollView>
                  )}
                </View>
                );
              })()}

              {/* ================= TEACHER TAB: EARLY EXIT LOGGING ================= */}
              {teacherTab === 'early_out' && (
                <ScrollView
                  ref={earlyOutScrollRef}
                  contentContainerStyle={[
                    styles.listContent,
                    { paddingBottom: keyboardVisible ? Math.max(keyboardHeight + 120, 420) : 140 }
                  ]}
                  keyboardShouldPersistTaps="handled"
                >
                  <View style={styles.formCard}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 6 }}>
                      <DepartureShieldIcon size={20} color="#DC2626" />
                      <Text style={[styles.formCardTitle, { marginLeft: 8, marginBottom: 0 }]}>
                        Log Student Early Departure
                      </Text>
                    </View>
                    <Text style={styles.formCardDesc}>
                      Records an early exit punch in the database and immediately delivers a high-priority push notification to the parent's phone.
                    </Text>

                    <DropdownPicker
                      label="SELECT STUDENT TO MARK OUT"
                      searchable={true}
                      placeholder="Search student by name or ID..."
                      value={earlyOutStudentId}
                      options={allStudents.map((s) => ({
                        value: s.student_id,
                        label: s.name,
                        subLabel: `ID #${s.student_id} • Parent: ${s.parent_phone}`,
                        icon: null,
                      }))}
                      onSelect={setEarlyOutStudentId}
                    />

                    <DropdownPicker
                      label="SELECT DEPARTURE REASON"
                      value={earlyOutReason}
                      options={[
                        { value: 'Medical / Sick', label: 'Medical / Sick', subLabel: 'High fever, unwell, medical emergency' },
                        { value: 'Family Emergency', label: 'Family Emergency', subLabel: 'Urgent family situation' },
                        { value: 'Doctor Appointment', label: 'Doctor Appointment', subLabel: 'Scheduled clinic visit' },
                        { value: 'Special Permission', label: 'Special Permission', subLabel: 'Prior teacher/dean approval' },
                        { value: 'Disciplinary / Sent Home', label: 'Disciplinary', subLabel: 'Sent home for violation' },
                        { value: 'Other / Custom', label: 'Other Reason', subLabel: 'Custom note specified below' },
                      ]}
                      onSelect={setEarlyOutReason}
                    />

                    <Text style={[styles.formLabel, { marginTop: 12 }]}>OR CUSTOM REASON</Text>
                    <TextInput
                      style={styles.textInputFull}
                      placeholder="e.g. Unwell, Fever, Prior Permission"
                      value={earlyOutReason}
                      onChangeText={setEarlyOutReason}
                      onFocus={() => {
                        setTimeout(() => {
                          earlyOutScrollRef.current?.scrollTo({ y: 180, animated: true });
                        }, 120);
                      }}
                    />

                    <Text style={[styles.formLabel, { marginTop: 12 }]}>INTERNAL NOTES (OPTIONAL)</Text>
                    <TextInput
                      style={[styles.textInputFull, { height: 70, textAlignVertical: 'top' }]}
                      placeholder="e.g. Left with father after phone verification"
                      multiline
                      value={earlyOutNotes}
                      onChangeText={setEarlyOutNotes}
                      onFocus={() => {
                        setTimeout(() => {
                          earlyOutScrollRef.current?.scrollToEnd({ animated: true });
                        }, 120);
                      }}
                    />

                    <TouchableOpacity
                      style={styles.submitActionBtn}
                      onPress={handleEarlyOutSubmit}
                      disabled={earlyOutSubmitting}
                    >
                      {earlyOutSubmitting ? (
                        <ActivityIndicator color="#FFFFFF" />
                      ) : (
                        <Text style={styles.submitActionBtnText}>Log Early Exit & Alert Parent</Text>
                      )}
                    </TouchableOpacity>
                  </View>
                </ScrollView>
              )}

              {/* ================= TEACHER TAB: DECLARE NOTICE OR HOLIDAY ================= */}
              {teacherTab === 'notices' && (
                <ScrollView
                  ref={noticesScrollRef}
                  contentContainerStyle={[
                    styles.listContent,
                    { paddingBottom: keyboardVisible ? Math.max(keyboardHeight + 120, 420) : 140 }
                  ]}
                  keyboardShouldPersistTaps="handled"
                >
                  <View style={styles.formCard}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 6 }}>
                      <MegaphoneNoticeIcon size={20} color="#D97706" />
                      <Text style={[styles.formCardTitle, { marginLeft: 8, marginBottom: 0 }]}>
                        Broadcast Notice or Holiday
                      </Text>
                    </View>
                    <Text style={styles.formCardDesc}>
                      Posts to the parent notice board and sends a push notification to every registered parent.
                    </Text>

                    <DropdownPicker
                      label="SELECT ANNOUNCEMENT CATEGORY"
                      value={annCategory}
                      options={[
                        { value: 'HOLIDAY', label: 'Holiday (Center Closed)', subLabel: 'Public holiday or break', icon: null },
                        { value: 'CLASS_CHANGE', label: 'Class Reschedule / Time Change', subLabel: 'Room or timing update', icon: null },
                        { value: 'EXAM', label: 'Exam & Test Schedule', subLabel: 'Upcoming test alert', icon: null },
                        { value: 'GENERAL', label: 'General Circular', subLabel: 'Administrative notice', icon: null },
                      ]}
                      onSelect={setAnnCategory}
                    />

                    <Text style={[styles.formLabel, { marginTop: 12 }]}>NOTICE TITLE</Text>
                    <TextInput
                      style={styles.textInputFull}
                      placeholder="e.g. Holiday on Guru Nanak Jayanti"
                      value={annTitle}
                      onChangeText={setAnnTitle}
                      onFocus={() => {
                        setTimeout(() => {
                          noticesScrollRef.current?.scrollTo({ y: 140, animated: true });
                        }, 120);
                      }}
                    />

                    <Text style={[styles.formLabel, { marginTop: 12 }]}>EFFECTIVE DATE / TIME</Text>
                    <TextInput
                      style={styles.textInputFull}
                      placeholder="e.g. Friday 28 Nov or Tomorrow 5 PM"
                      value={annDate}
                      onChangeText={setAnnDate}
                      onFocus={() => {
                        setTimeout(() => {
                          noticesScrollRef.current?.scrollTo({ y: 200, animated: true });
                        }, 120);
                      }}
                    />

                    <View style={{ marginTop: 12 }}>
                      <DropdownPicker
                        label="TARGET CLASS / BATCH *"
                        value={annBatchGrade}
                        options={getClassDropdownOptions({ includeAll: true, ensureValue: annBatchGrade })}
                        onSelect={setAnnBatchGrade}
                        placeholder="Select Target Class / Batch..."
                        searchable={instituteClasses.length > 6}
                      />
                    </View>

                    <Text style={[styles.formLabel, { marginTop: 12 }]}>DESCRIPTION / DETAILS</Text>
                    <TextInput
                      style={[styles.textInputFull, { height: 90, textAlignVertical: 'top' }]}
                      placeholder="Provide complete details for parents..."
                      multiline
                      value={annDesc}
                      onChangeText={setAnnDesc}
                      onFocus={() => {
                        setTimeout(() => {
                          noticesScrollRef.current?.scrollToEnd({ animated: true });
                        }, 120);
                      }}
                    />

                    <TouchableOpacity
                      style={styles.submitActionBtn}
                      onPress={handleAnnouncementSubmit}
                      disabled={annSubmitting}
                    >
                      {annSubmitting ? (
                        <ActivityIndicator color="#FFFFFF" />
                      ) : (
                        <Text style={styles.submitActionBtnText}>Broadcast Notice to All Parents</Text>
                      )}
                    </TouchableOpacity>
                  </View>

                  <Text style={[styles.sectionHeading, { marginTop: 20, marginBottom: 8 }]}>Active Notices</Text>
                  {announcements.map((item) => (
                    <View key={item.id} style={styles.announcementCard}>
                      <View style={styles.annTopRow}>
                        <View style={styles.categoryPill}>
                          <Text style={styles.categoryPillText}>{item.category}</Text>
                        </View>
                        <TouchableOpacity onPress={() => handleDeleteAnnouncement(item.id)}>
                          <Text style={{ color: '#EF4444', fontWeight: '700', fontSize: 12 }}>Delete</Text>
                        </TouchableOpacity>
                      </View>
                      <Text style={styles.annTitle}>{item.title}</Text>
                      <Text style={styles.annDesc}>{item.description}</Text>
                      <Text style={styles.annMeta}>
                        {item.effective_date ? `Effective: ${item.effective_date} • ` : ''}
                        Posted by: {item.created_by || 'Institute'} • Batch: {item.batch_grade || 'All'}
                      </Text>
                    </View>
                  ))}
                </ScrollView>
              )}

              {/* ================= TEACHER TAB: TIMETABLE MANAGEMENT ================= */}
              {teacherTab === 'timetable_mgmt' && (
                <ScrollView
                  ref={timetableScrollRef}
                  contentContainerStyle={[
                    styles.listContent,
                    { paddingBottom: keyboardVisible ? Math.max(keyboardHeight + 120, 420) : 140 }
                  ]}
                  keyboardShouldPersistTaps="handled"
                >
                  <View style={[styles.formCard, { marginBottom: 14 }]}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 6 }}>
                      <ScheduleCalendarIcon size={20} color="#4F46E5" />
                      <Text style={[styles.formCardTitle, { marginLeft: 8, marginBottom: 0 }]}>
                        Upload Timetable Image Poster
                      </Text>
                    </View>
                    <Text style={{ fontSize: 12, color: '#64748B', marginBottom: 10 }}>
                      Upload a timetable photo/poster directly from your gallery so parents see the visual schedule immediately.
                    </Text>

                    <View style={{ marginBottom: 10 }}>
                      <Text style={styles.formLabel}>TITLE</Text>
                      <TextInput
                        style={styles.textInputFull}
                        value={ttImageTitle}
                        onChangeText={setTtImageTitle}
                        placeholder="Weekly Timetable"
                      />
                    </View>

                    <DropdownPicker
                      label="CLASS / BATCH *"
                      value={ttImageGrade}
                      options={getClassDropdownOptions({ includeAll: true, ensureValue: ttImageGrade })}
                      onSelect={setTtImageGrade}
                      placeholder="Select Class / Batch..."
                      searchable={instituteClasses.length > 6}
                    />

                    <TouchableOpacity
                      style={[styles.submitActionBtn, { backgroundColor: '#4F46E5' }]}
                      onPress={handlePickAndUploadTimetableImage}
                      disabled={ttImageUploading}
                    >
                      {ttImageUploading ? (
                        <ActivityIndicator color="#FFFFFF" />
                      ) : (
                        <Text style={styles.submitActionBtnText}>Pick & Upload Timetable Image</Text>
                      )}
                    </TouchableOpacity>

                    {timetableImages.length > 0 && (
                      <View style={{ marginTop: 14, gap: 10 }}>
                        {timetableImages.map((img) => (
                          <View
                            key={img.id}
                            style={{
                              borderWidth: 1,
                              borderColor: '#E2E8F0',
                              borderRadius: 14,
                              padding: 10,
                              backgroundColor: '#F8FAFC',
                            }}
                          >
                            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                              <View style={{ flex: 1 }}>
                                <Text style={{ fontSize: 13, fontWeight: '800', color: '#0F172A' }}>
                                  {img.title} ({img.grade})
                                </Text>
                                <Text style={{ fontSize: 11, color: '#64748B' }}>{img.updated_at || ''}</Text>
                              </View>
                              <TouchableOpacity
                                onPress={() => handleDeleteTimetableImage(img.id)}
                                style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8, backgroundColor: '#FEE2E2' }}
                              >
                                <Text style={{ fontSize: 11, fontWeight: '800', color: '#DC2626' }}>Delete</Text>
                              </TouchableOpacity>
                            </View>
                            <TouchableOpacity
                              activeOpacity={0.9}
                              onPress={() => setFullscreenTtImageUrl(`${SERVER_URL}${img.image_url}`)}
                            >
                              <Image
                                source={{ uri: `${SERVER_URL}${img.image_url}` }}
                                style={{ width: '100%', height: 180, borderRadius: 10, backgroundColor: '#FFFFFF' }}
                                resizeMode="contain"
                              />
                            </TouchableOpacity>
                          </View>
                        ))}
                      </View>
                    )}
                  </View>

                  <View style={styles.formCard}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 6 }}>
                      <ScheduleCalendarIcon size={20} color="#0284C7" />
                      <Text style={[styles.formCardTitle, { marginLeft: 8, marginBottom: 0 }]}>
                        Add Weekly Timetable Slot
                      </Text>
                    </View>

                    <DropdownPicker
                      label="SELECT DAY OF WEEK"
                      value={ttDay}
                      options={DAYS_OF_WEEK.map((d) => ({
                        value: d,
                        label: `${d}`,
                        icon: null,
                      }))}
                      onSelect={setTtDay}
                    />

                    <Text style={styles.formLabel}>SUBJECT</Text>
                    <TextInput
                      style={styles.textInputFull}
                      placeholder="e.g. Chemistry - Organic"
                      value={ttSubject}
                      onChangeText={setTtSubject}
                      onFocus={() => {
                        setTimeout(() => {
                          timetableScrollRef.current?.scrollTo({ y: 120, animated: true });
                        }, 120);
                      }}
                    />

                    <Text style={[styles.formLabel, { marginTop: 12 }]}>TIME SLOT</Text>
                    <TextInput
                      style={styles.textInputFull}
                      placeholder="e.g. 04:00 PM - 05:30 PM"
                      value={ttTimeSlot}
                      onChangeText={setTtTimeSlot}
                      onFocus={() => {
                        setTimeout(() => {
                          timetableScrollRef.current?.scrollTo({ y: 180, animated: true });
                        }, 120);
                      }}
                    />

                    <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.formLabel}>FACULTY NAME</Text>
                        <TextInput
                          style={styles.textInputFull}
                          placeholder="e.g. Kunal Sir"
                          value={ttTeacher}
                          onChangeText={setTtTeacher}
                          onFocus={() => {
                            setTimeout(() => {
                              timetableScrollRef.current?.scrollToEnd({ animated: true });
                            }, 120);
                          }}
                        />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.formLabel}>ROOM</Text>
                        <TextInput
                          style={styles.textInputFull}
                          placeholder="e.g. Room 1"
                          value={ttRoom}
                          onChangeText={setTtRoom}
                          onFocus={() => {
                            setTimeout(() => {
                              timetableScrollRef.current?.scrollToEnd({ animated: true });
                            }, 120);
                          }}
                        />
                      </View>
                    </View>

                    <View style={{ marginTop: 12 }}>
                      <DropdownPicker
                        label="CLASS / BATCH *"
                        value={ttBatchGrade}
                        options={getClassDropdownOptions({ includeAll: true, ensureValue: ttBatchGrade })}
                        onSelect={setTtBatchGrade}
                        placeholder="Select Class / Batch..."
                        searchable={instituteClasses.length > 6}
                      />
                    </View>

                    <TouchableOpacity
                      style={styles.submitActionBtn}
                      onPress={handleTimetableSubmit}
                      disabled={ttSubmitting}
                    >
                      {ttSubmitting ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.submitActionBtnText}>Add Slot to Schedule</Text>}
                    </TouchableOpacity>
                  </View>

                  <Text style={[styles.sectionHeading, { marginTop: 20, marginBottom: 8 }]}>Current Routine</Text>

                  <DropdownPicker
                    label="FILTER ROUTINE BY CLASS / BATCH"
                    value={ttClassFilter}
                    options={getClassDropdownOptions({ includeAll: true })}
                    onSelect={setTtClassFilter}
                    placeholder="All Classes"
                    searchable={instituteClasses.length > 6}
                  />

                  {/* Day Filter Pills matching Web Portal */}
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    style={{ marginBottom: 12 }}
                    contentContainerStyle={{ gap: 6 }}
                  >
                    {['All', ...DAYS_OF_WEEK].map((d) => {
                      const active = ttDayFilter === d;
                      return (
                        <TouchableOpacity
                          key={d}
                          style={[styles.dayPill, active && styles.dayPillActive]}
                          onPress={() => setTtDayFilter(d)}
                        >
                          <Text style={[styles.dayPillText, active && styles.dayPillTextActive]}>
                            {d === 'All' ? 'All Days' : d}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>

                  {timetableSlots
                    .filter((s) => {
                      const dayOk = ttDayFilter === 'All' || (s.day || '').toLowerCase() === ttDayFilter.toLowerCase();
                      const cf = (ttClassFilter || 'All').trim().toLowerCase();
                      const classOk = cf === 'all' || (s.grade || 'All').trim().toLowerCase() === cf;
                      return dayOk && classOk;
                    })
                    .map((slot) => (
                    <View key={slot.id} style={styles.timetableCard}>
                      <View style={styles.ttHeaderRow}>
                        <View style={styles.timeBadge}>
                          <ScheduleCalendarIcon size={12} color="#4338CA" />
                          <Text style={styles.timeBadgeText}>{slot.day} • {slot.time_slot}</Text>
                        </View>
                        <TouchableOpacity
                          style={styles.ttDeleteBtn}
                          onPress={() => handleDeleteTimetableSlot(slot.id)}
                          activeOpacity={0.7}
                        >
                          <Text style={styles.ttDeleteBtnText}>Delete</Text>
                        </TouchableOpacity>
                      </View>

                      <Text style={styles.ttSubjectText}>{slot.subject}</Text>

                      <View style={styles.ttMetaRow}>
                        <View style={styles.ttMetaItem}>
                          <Text style={styles.ttMetaLabel}>Faculty: </Text>
                          <Text style={styles.ttMetaVal}>{slot.teacher || 'Assigned'}</Text>
                        </View>
                        {slot.room ? (
                          <View style={styles.ttMetaItem}>
                            <Text style={styles.ttMetaLabel}>Room: </Text>
                            <Text style={styles.ttMetaVal}>{slot.room}</Text>
                          </View>
                        ) : null}
                        <View style={styles.ttMetaItem}>
                          <Text style={styles.ttMetaLabel}>Class: </Text>
                          <Text style={styles.ttMetaVal}>{slot.grade || 'All'}</Text>
                        </View>
                      </View>
                    </View>
                  ))}
                </ScrollView>
              )}

              {/* ================= TEACHER TAB: TESTS & GRADING ================= */}
              {teacherTab === 'tests_mgmt' && (
                <ScrollView
                  ref={testsScrollRef}
                  contentContainerStyle={[
                    styles.listContent,
                    { paddingBottom: keyboardVisible ? Math.max(keyboardHeight + 120, 420) : 140 }
                  ]}
                  keyboardShouldPersistTaps="handled"
                >
                  {selectedTestForGrading ? (
                    <View style={styles.formCard}>
                      {/* Grading Card Header with Done button */}
                      <View style={styles.gradingHeaderTop}>
                        <View style={{ flex: 1, marginRight: 10 }}>
                          <Text style={styles.formCardTitle} numberOfLines={2}>
                            Grading: {selectedTestForGrading.name}
                          </Text>
                          <Text style={styles.formCardDesc}>
                            Subject: {selectedTestForGrading.subject} • Max Marks: {selectedTestForGrading.max_marks} • Class: {selectedTestForGrading.grade || 'All'}
                          </Text>
                        </View>
                        <TouchableOpacity
                          style={[styles.doneBtnPill, { flexDirection: 'row', alignItems: 'center' }]}
                          onPress={() => setSelectedTestForGrading(null)}
                          activeOpacity={0.7}
                        >
                          <CloseIcon size={12} color="#475569" />
                          <Text style={[styles.doneBtnText, { marginLeft: 4 }]}>Close</Text>
                        </TouchableOpacity>
                      </View>

                      {/* Search Student inside Grading View */}
                      {allStudents.length > 4 && (
                        <View style={[styles.searchBoxWrapper, { marginTop: 4, marginBottom: 10 }]}>
                          <SearchMagnifierIcon size={14} color="#64748B" />
                          <TextInput
                            style={styles.searchBoxInput}
                            placeholder="Filter student by name or ID..."
                            placeholderTextColor="#94A3B8"
                            value={gradeStudentSearch}
                            onChangeText={setGradeStudentSearch}
                          />
                          {gradeStudentSearch ? (
                            <TouchableOpacity onPress={() => setGradeStudentSearch('')}>
                              <CloseIcon size={14} color="#94A3B8" />
                            </TouchableOpacity>
                          ) : null}
                        </View>
                      )}

                      {/* Column Guide */}
                      <View style={styles.gradeColumnsHeader}>
                        <Text style={[styles.columnLabelText, { flex: 1 }]}>STUDENT & REMARKS</Text>
                        <Text style={[styles.columnLabelText, { width: 85, textAlign: 'center' }]}>
                          MARKS (/{selectedTestForGrading.max_marks})
                        </Text>
                      </View>

                      {/* Student Rows (scoped to Test Batch when not All) */}
                      {allStudents
                        .filter((st) => {
                          const tg = (selectedTestForGrading?.grade || 'All').trim().toLowerCase();
                          if (tg && tg !== 'all' && (st.grade || '').trim().toLowerCase() !== tg) {
                            return false;
                          }
                          const q = debouncedGradeStudentSearch.trim().toLowerCase();
                          if (!q) return true;
                          return (
                            (st.name || '').toLowerCase().includes(q) ||
                            (st.student_id || '').toLowerCase().includes(q)
                          );
                        })
                        .map((st) => {
                          const curMark = testGradesMap[st.student_id] || '';
                          const maxM = selectedTestForGrading.max_marks || 100;
                          const pctPreview = curMark !== '' && !isNaN(parseInt(curMark, 10))
                            ? Math.round((parseInt(curMark, 10) / maxM) * 100)
                            : null;
                          const hasSavedScore = !!savedTestScoresMap[st.student_id];

                          return (
                        <View key={st.student_id} style={styles.studentGradeCard}>
                          <View style={[styles.studentGradeTopRow, { justifyContent: 'space-between' }]}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
                              <View style={styles.gradeAvatarBox}>
                                <Text style={styles.gradeAvatarInitial}>
                                  {st.name ? st.name.charAt(0).toUpperCase() : 'S'}
                                </Text>
                              </View>
                              <Text style={styles.stGradeName} numberOfLines={1}>#{st.student_id} {st.name}</Text>
                            </View>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                              {pctPreview !== null && (
                                <View style={styles.gradePctChip}>
                                  <Text style={styles.gradePctChipText}>{pctPreview}%</Text>
                                </View>
                              )}
                              {hasSavedScore && (
                                <TouchableOpacity
                                  style={styles.clearScoreBtn}
                                  onPress={() => handleDeleteStudentScore(st)}
                                  activeOpacity={0.75}
                                >
                                  <TrashDeleteIcon size={12} color="#DC2626" />
                                </TouchableOpacity>
                              )}
                            </View>
                          </View>

                          <View style={styles.gradeInputRow}>
                            <View style={{ flex: 1, marginRight: 10 }}>
                              <TextInput
                                style={styles.remarksInput}
                                placeholder="Teacher remarks..."
                                placeholderTextColor="#94A3B8"
                                value={testRemarksMap[st.student_id] || ''}
                                onChangeText={(t) => setTestRemarksMap({ ...testRemarksMap, [st.student_id]: t })}
                              />
                            </View>
                            <View style={{ width: 85 }}>
                              <TextInput
                                style={styles.marksInput}
                                placeholder="Score"
                                placeholderTextColor="#94A3B8"
                                keyboardType="numeric"
                                maxLength={4}
                                value={curMark}
                                onChangeText={(val) => setTestGradesMap({ ...testGradesMap, [st.student_id]: val })}
                              />
                            </View>
                          </View>
                        </View>
                          );
                        })}

                      <TouchableOpacity
                        style={[styles.submitActionBtn, { marginTop: 16 }]}
                        onPress={handlePublishTestScores}
                        disabled={testSubmitting}
                        activeOpacity={0.8}
                      >
                        {testSubmitting ? (
                          <ActivityIndicator color="#FFFFFF" />
                        ) : (
                          <Text style={styles.submitActionBtnText}>Publish & Push Notify Parents</Text>
                        )}
                      </TouchableOpacity>
                    </View>
                  ) : (
                    <View>
                      <View style={styles.formCard}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 6 }}>
                          <GradeClipboardIcon size={20} color="#7C3AED" />
                          <Text style={[styles.formCardTitle, { marginLeft: 8, marginBottom: 0 }]}>
                            Create New Test
                          </Text>
                        </View>
                        <Text style={styles.formCardDesc}>Define test details and enter student scores.</Text>

                        <Text style={styles.formLabel}>TEST TITLE</Text>
                        <TextInput
                          style={styles.textInputFull}
                          placeholder="e.g. Test 4 - Organic Reactions"
                          value={newTestName}
                          onChangeText={setNewTestName}
                        />

                        <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
                          <View style={{ flex: 1.5 }}>
                            <Text style={styles.formLabel}>SUBJECT</Text>
                            <TextInput
                              style={styles.textInputFull}
                              placeholder="e.g. Chemistry"
                              value={newTestSubject}
                              onChangeText={setNewTestSubject}
                            />
                          </View>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.formLabel}>MAX MARKS</Text>
                            <TextInput
                              style={styles.textInputFull}
                              placeholder="100"
                              keyboardType="numeric"
                              value={newTestMaxMarks}
                              onChangeText={setNewTestMaxMarks}
                            />
                          </View>
                        </View>

                        <View style={{ marginTop: 12 }}>
                          <Text style={styles.formLabel}>DATE (YYYY-MM-DD)</Text>
                          <TextInput
                            style={styles.textInputFull}
                            placeholder="e.g. 2026-12-09"
                            value={newTestDate}
                            onChangeText={setNewTestDate}
                          />
                        </View>

                        <View style={{ marginTop: 12 }}>
                          <DropdownPicker
                            label="CLASS / BATCH *"
                            value={newTestGrade}
                            options={getClassDropdownOptions({ includeAll: true, ensureValue: newTestGrade })}
                            onSelect={setNewTestGrade}
                            placeholder="Select Class / Batch..."
                            searchable={instituteClasses.length > 6}
                          />
                        </View>

                        <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
                          <TouchableOpacity
                            style={[styles.cardActionBtn, styles.cardActionBtnBlue, { paddingVertical: 10 }]}
                            onPress={async () => {
                              const doc = await pickMediaFileBase64('Question Paper');
                              if (doc) setNewTestQpDoc(doc);
                            }}
                          >
                            <Text style={[styles.cardActionBtnText, { color: '#0284C7', textAlign: 'center' }]} numberOfLines={1}>
                              {newTestQpDoc ? `QP: ${newTestQpDoc.fileName || 'Selected'} ✓` : 'Upload Question Paper'}
                            </Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={[styles.cardActionBtn, { backgroundColor: '#DCFCE7', borderColor: '#86EFAC', paddingVertical: 10 }]}
                            onPress={async () => {
                              const doc = await pickMediaFileBase64('Answer Sheet', true);
                              if (doc) setNewTestAsDoc(doc);
                            }}
                          >
                            <Text style={[styles.cardActionBtnText, { color: '#166534', textAlign: 'center' }]} numberOfLines={1}>
                              {newTestAsDoc ? `Ans: ${newTestAsDoc.fileName || 'Selected'} ✓` : 'Upload Answer Sheet'}
                            </Text>
                          </TouchableOpacity>
                        </View>

                        <TouchableOpacity
                          style={styles.submitActionBtn}
                          onPress={handleCreateTest}
                          disabled={testSubmitting}
                        >
                          {testSubmitting ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.submitActionBtnText}>Create Test</Text>}
                        </TouchableOpacity>
                      </View>

                      <Text style={[styles.sectionHeading, { marginTop: 20, marginBottom: 8 }]}>Cumulative Test Score (Batch-Wise)</Text>
                      <View style={[styles.formCard, { marginBottom: 14 }]}>
                        <Text style={styles.formCardDesc}>
                          Compile all tests given by every student in a class/batch and export a formatted Excel workbook (.xlsx).
                        </Text>

                        <DropdownPicker
                          label="SELECT CLASS / BATCH TO COMPILE"
                          value={batchCumGrade}
                          options={getClassDropdownOptions({ includeAll: true, ensureValue: batchCumGrade })}
                          onSelect={setBatchCumGrade}
                          placeholder="Choose Class / Batch (or All)..."
                          searchable={instituteClasses.length > 6}
                        />

                        <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
                          <TouchableOpacity
                            style={[styles.cardActionBtn, styles.cardActionBtnIndigo, { flex: 1, paddingVertical: 10 }]}
                            onPress={() => fetchBatchCumulative(batchCumGrade)}
                            disabled={batchCumLoading}
                          >
                            <Text style={[styles.cardActionBtnText, { color: '#4338CA' }]}>
                              {batchCumLoading ? 'Compiling...' : 'Compile Batch Scores'}
                            </Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={[styles.cardActionBtn, { flex: 1.2, paddingVertical: 10, backgroundColor: '#059669', borderColor: '#047857' }]}
                            onPress={handleExportBatchCumulativeExcel}
                            disabled={batchCumExporting}
                          >
                            <Text style={[styles.cardActionBtnText, { color: '#FFFFFF' }]}>
                              {batchCumExporting ? 'Exporting...' : 'Export Excel (.xlsx)'}
                            </Text>
                          </TouchableOpacity>
                        </View>

                        {batchCumData ? (
                          <View style={{ marginTop: 12 }}>
                            <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10 }}>
                              <View style={{ flex: 1, backgroundColor: '#F8FAFC', padding: 8, borderRadius: 10, borderWidth: 1, borderColor: '#E2E8F0' }}>
                                <Text style={{ fontSize: 9, fontWeight: '800', color: '#64748B' }}>STUDENTS</Text>
                                <Text style={{ fontSize: 15, fontWeight: '900', color: '#0F172A' }}>{batchCumData.student_count || 0}</Text>
                              </View>
                              <View style={{ flex: 1, backgroundColor: '#F8FAFC', padding: 8, borderRadius: 10, borderWidth: 1, borderColor: '#E2E8F0' }}>
                                <Text style={{ fontSize: 9, fontWeight: '800', color: '#64748B' }}>TESTS</Text>
                                <Text style={{ fontSize: 15, fontWeight: '900', color: '#4338CA' }}>{batchCumData.test_count || 0}</Text>
                              </View>
                              <View style={{ flex: 1, backgroundColor: '#F8FAFC', padding: 8, borderRadius: 10, borderWidth: 1, borderColor: '#E2E8F0' }}>
                                <Text style={{ fontSize: 9, fontWeight: '800', color: '#64748B' }}>BATCH AVG</Text>
                                <Text style={{ fontSize: 15, fontWeight: '900', color: '#059669' }}>{batchCumData.batch_average_pct ?? 0}%</Text>
                              </View>
                            </View>

                            {Array.isArray(batchCumData.students) && batchCumData.students.length > 0 ? (
                              <ScrollView horizontal showsHorizontalScrollIndicator={true}>
                                <View style={{ borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 10, overflow: 'hidden', minWidth: 420 }}>
                                  <View style={{ flexDirection: 'row', backgroundColor: '#EEF2FF', paddingVertical: 7, paddingHorizontal: 10 }}>
                                    <Text style={{ width: 42, fontSize: 10, fontWeight: '900', color: '#3730A3' }}>RANK</Text>
                                    <Text style={{ width: 150, fontSize: 10, fontWeight: '900', color: '#3730A3' }}>STUDENT</Text>
                                    <Text style={{ width: 62, fontSize: 10, fontWeight: '900', color: '#3730A3', textAlign: 'center' }}>TESTS</Text>
                                    <Text style={{ width: 92, fontSize: 10, fontWeight: '900', color: '#3730A3', textAlign: 'center' }}>TOTAL</Text>
                                    <Text style={{ width: 70, fontSize: 10, fontWeight: '900', color: '#3730A3', textAlign: 'right' }}>OVERALL %</Text>
                                  </View>
                                  {batchCumData.students.map((st) => (
                                    <View key={st.student_id} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 7, paddingHorizontal: 10, borderTopWidth: 1, borderColor: '#F1F5F9', backgroundColor: '#FFFFFF' }}>
                                      <Text style={{ width: 42, fontSize: 11, fontWeight: '900', color: '#4338CA' }}>#{st.rank}</Text>
                                      <View style={{ width: 150, paddingRight: 6 }}>
                                        <Text style={{ fontSize: 12, fontWeight: '800', color: '#0F172A' }} numberOfLines={1}>{st.student_name}</Text>
                                        <Text style={{ fontSize: 10, color: '#64748B' }} numberOfLines={1}>#{st.student_id} • {st.grade || 'General'}</Text>
                                      </View>
                                      <Text style={{ width: 62, fontSize: 11, fontWeight: '700', color: '#334155', textAlign: 'center' }}>
                                        {st.tests_taken}/{batchCumData.test_count || 0}
                                      </Text>
                                      <Text style={{ width: 92, fontSize: 11, fontWeight: '700', color: '#334155', textAlign: 'center' }}>
                                        {st.total_obtained}/{st.total_max}
                                      </Text>
                                      <Text style={{ width: 70, fontSize: 12, fontWeight: '900', color: st.overall_pct >= 75 ? '#059669' : st.overall_pct >= 50 ? '#D97706' : '#DC2626', textAlign: 'right' }}>
                                        {st.overall_pct}%
                                      </Text>
                                    </View>
                                  ))}
                                </View>
                              </ScrollView>
                            ) : (
                              <Text style={{ fontSize: 12, color: '#64748B', fontStyle: 'italic' }}>
                                No students/scores compiled for "{batchCumGrade}" yet.
                              </Text>
                            )}
                          </View>
                        ) : null}
                      </View>

                      <Text style={[styles.sectionHeading, { marginTop: 10, marginBottom: 8 }]}>Tests & Cumulative History</Text>
                      {teacherTests.length > 0 && (
                        <View style={{ marginBottom: 12 }}>
                          <DropdownPicker
                            label="QUICK SELECT TEST TO GRADE"
                            placeholder="Choose a test from list..."
                            value=""
                            options={teacherTests.map((t) => ({
                              value: t.id,
                              label: t.name,
                              subLabel: `${t.subject} • Max: ${t.max_marks} • Graded: ${t.graded_students_count || 0}`,
                              icon: null,
                            }))}
                            onSelect={(testId) => {
                              const found = teacherTests.find((x) => x.id === testId);
                              if (found) handleSelectTestForGrading(found);
                            }}
                          />
                        </View>
                      )}
                      {teacherTests.map((t) => (
                        <View key={t.id} style={styles.testScoreCard}>
                          <View style={styles.testCardTop}>
                            <View style={{ flex: 1, marginRight: 10 }}>
                              <Text style={styles.testNameText}>{t.name}</Text>
                              <Text style={styles.testSubjectText}>
                                {t.subject} • Max: {t.max_marks}
                                {t.test_date ? ` • ${t.test_date}` : ''}
                                {t.grade && t.grade !== 'All' ? ` • ${t.grade}` : ''}
                              </Text>
                              <Text style={styles.ttMetaText}>
                                Graded: {t.graded_students_count} students {t.class_average_pct !== null && t.class_average_pct !== undefined ? `• Average: ${t.class_average_pct}%` : ''}
                              </Text>
                            </View>
                            <TouchableOpacity
                              style={styles.gradeActionBtn}
                              onPress={() => handleSelectTestForGrading(t)}
                            >
                              <Text style={styles.gradeActionBtnText}>Grade Marks</Text>
                            </TouchableOpacity>
                          </View>

                          {/* Question Paper & Answer Sheet Upload / View Buttons */}
                          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                            <TouchableOpacity
                              style={[styles.cardActionBtn, styles.cardActionBtnBlue, { flex: 1 }]}
                              disabled={uploadingTestDocKey === `${t.id}:question_paper`}
                              onPress={() => handleUploadDocForExistingTest(t.id, 'question_paper')}
                            >
                              <Text style={[styles.cardActionBtnText, { color: '#0284C7' }]}>
                                {uploadingTestDocKey === `${t.id}:question_paper`
                                  ? 'Uploading...'
                                  : t.has_question_paper ? 'Replace QP' : 'Upload Question Paper'}
                              </Text>
                            </TouchableOpacity>
                            {t.has_question_paper && t.question_paper_url && (
                              <TouchableOpacity
                                style={[styles.cardActionBtn, { flex: 0, backgroundColor: '#EEF2FF', borderColor: '#C7D2FE' }]}
                                onPress={() =>
                                  openMaskedFile(
                                    t.question_paper_url,
                                    t.question_paper_name || `Question_Paper_${t.name}.pdf`,
                                    `${t.name} • Question Paper`
                                  )
                                }
                              >
                                <Text style={[styles.cardActionBtnText, { color: '#3730A3' }]}>View QP</Text>
                              </TouchableOpacity>
                            )}
                            <TouchableOpacity
                              style={[styles.cardActionBtn, { flex: 1, backgroundColor: '#ECFDF5', borderColor: '#A7F3D0' }]}
                              disabled={uploadingTestDocKey === `${t.id}:answer_sheet`}
                              onPress={() => handleUploadDocForExistingTest(t.id, 'answer_sheet')}
                            >
                              <Text style={[styles.cardActionBtnText, { color: '#047857' }]}>
                                {uploadingTestDocKey === `${t.id}:answer_sheet`
                                  ? 'Uploading...'
                                  : t.has_answer_sheet ? 'Replace Ans' : 'Upload Answer Sheet'}
                              </Text>
                            </TouchableOpacity>
                            {t.has_answer_sheet && t.answer_sheet_url && (
                              <TouchableOpacity
                                style={[styles.cardActionBtn, { flex: 0, backgroundColor: '#DCFCE7', borderColor: '#86EFAC' }]}
                                onPress={() =>
                                  openMaskedFile(
                                    t.answer_sheet_url,
                                    t.answer_sheet_name || `Answer_Sheet_${t.name}.pdf`,
                                    `${t.name} • Answer Sheet`
                                  )
                                }
                              >
                                <Text style={[styles.cardActionBtnText, { color: '#166534' }]}>View Ans</Text>
                              </TouchableOpacity>
                            )}
                          </View>

                          {/* Edit & Delete Buttons on Each Test Grade Card */}
                          <View style={styles.testCardActionRow}>
                            <TouchableOpacity
                              style={[styles.cardActionBtn, styles.cardActionBtnBlue]}
                              onPress={() => handleOpenEditTest(t)}
                              activeOpacity={0.75}
                            >
                              <EditPencilIcon size={13} color="#0284C7" />
                              <Text style={[styles.cardActionBtnText, { color: '#0284C7' }]}>Edit Test</Text>
                            </TouchableOpacity>

                            <TouchableOpacity
                              style={[styles.cardActionBtn, styles.cardActionBtnRed]}
                              onPress={() => handleDeleteTest(t)}
                              activeOpacity={0.75}
                            >
                              <TrashDeleteIcon size={13} color="#DC2626" />
                              <Text style={[styles.cardActionBtnText, { color: '#DC2626' }]}>Delete Test</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      ))}
                    </View>
                  )}
                </ScrollView>
              )}

              {/* ================= TEACHER TAB: COURSE BILLING (ADMIN OR ASSIGNED ONLY) ================= */}
              {teacherTab === 'billing_mgmt' && (teacherData?.is_payroll_admin || teacherData?.can_access_billing) && (
                <TeacherBillingScreen
                  serverUrl={SERVER_URL}
                  instituteCode={instituteCode}
                  instituteName={instituteMeta?.name || instituteCode.toUpperCase()}
                  instituteMeta={instituteMeta}
                  teacherToken={teacherSessionToken}
                  allStudents={allStudents}
                  instituteClasses={instituteClasses}
                  onEditBranding={() => {
                    setBrandingFirstTimePrompt(false);
                    setBrandingModalVisible(true);
                  }}
                  onAuthInvalid={handleLogout}
                />
              )}

              {/* ================= TEACHER TAB: COMPANY & MARKETING EXPENSES (ADMIN OR ASSIGNED ONLY) ================= */}
              {teacherTab === 'expenses_mgmt' && (teacherData?.is_payroll_admin || teacherData?.can_access_expenses) && (
                <TeacherExpensesScreen
                  serverUrl={SERVER_URL}
                  instituteCode={instituteCode}
                  teacherToken={teacherSessionToken}
                  onAuthInvalid={handleLogout}
                />
              )}

              {/* ================= TEACHER TAB: ENQUIRIES & LEADS (ADMIN OR ASSIGNED ONLY) ================= */}
              {teacherTab === 'enquiries_mgmt' && (teacherData?.is_payroll_admin || teacherData?.can_access_enquiries) && (
                <TeacherEnquiriesScreen
                  serverUrl={SERVER_URL}
                  instituteCode={instituteCode}
                  teacherToken={teacherSessionToken}
                  instituteClasses={instituteClasses}
                  onAuthInvalid={handleLogout}
                />
              )}
              </SwipeablePager>

              {/* TEACHER FLOATING ACTION TOOLBAR WHEN KEYBOARD IS ACTIVE */}
              {keyboardVisible && teacherTab !== 'home' && (
                <View style={styles.keyboardToolbar}>
                  <TouchableOpacity
                    style={[styles.keyboardToolbarDismissBtn, { flexDirection: 'row', alignItems: 'center' }]}
                    onPress={() => Keyboard.dismiss()}
                    activeOpacity={0.75}
                  >
                    <CloseIcon size={12} color="#E0E7FF" />
                    <Text style={[styles.keyboardToolbarDismissText, { marginLeft: 6 }]}>Hide Keyboard</Text>
                  </TouchableOpacity>

                  {teacherTab === 'early_out' && (
                    <TouchableOpacity
                      style={styles.keyboardToolbarActionBtn}
                      onPress={handleEarlyOutSubmit}
                      disabled={earlyOutSubmitting}
                      activeOpacity={0.75}
                    >
                      {earlyOutSubmitting ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <Text style={styles.keyboardToolbarActionText}>Log Early Exit ›</Text>
                      )}
                    </TouchableOpacity>
                  )}

                  {teacherTab === 'notices' && (
                    <TouchableOpacity
                      style={styles.keyboardToolbarActionBtn}
                      onPress={handleAnnouncementSubmit}
                      disabled={annSubmitting}
                      activeOpacity={0.75}
                    >
                      {annSubmitting ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <Text style={styles.keyboardToolbarActionText}>Broadcast Notice ›</Text>
                      )}
                    </TouchableOpacity>
                  )}

                  {teacherTab === 'timetable_mgmt' && (
                    <TouchableOpacity
                      style={styles.keyboardToolbarActionBtn}
                      onPress={handleTimetableSubmit}
                      disabled={ttSubmitting}
                      activeOpacity={0.75}
                    >
                      {ttSubmitting ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <Text style={styles.keyboardToolbarActionText}>Add Slot ›</Text>
                      )}
                    </TouchableOpacity>
                  )}

                  {teacherTab === 'tests_mgmt' && selectedTestForGrading && (
                    <TouchableOpacity
                      style={[styles.keyboardToolbarActionBtn, { backgroundColor: '#7C3AED' }]}
                      onPress={handlePublishTestScores}
                      disabled={testSubmitting}
                      activeOpacity={0.75}
                    >
                      {testSubmitting ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <Text style={styles.keyboardToolbarActionText}>Publish Scores ›</Text>
                      )}
                    </TouchableOpacity>
                  )}

                  {teacherTab === 'tests_mgmt' && !selectedTestForGrading && (
                    <TouchableOpacity
                      style={styles.keyboardToolbarActionBtn}
                      onPress={handleCreateTest}
                      disabled={testSubmitting}
                      activeOpacity={0.75}
                    >
                      {testSubmitting ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <Text style={styles.keyboardToolbarActionText}>Create Test ›</Text>
                      )}
                    </TouchableOpacity>
                  )}

                  {teacherTab === 'students_mgmt' && showStudentForm && (
                    <TouchableOpacity
                      style={styles.keyboardToolbarActionBtn}
                      onPress={handleSaveStudent}
                      disabled={studentSubmitting}
                      activeOpacity={0.75}
                    >
                      {studentSubmitting ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <Text style={styles.keyboardToolbarActionText}>
                          {editingStudentId ? 'Update Student ›' : 'Save Student ›'}
                        </Text>
                      )}
                    </TouchableOpacity>
                  )}

                  {teacherTab === 'teachers_mgmt' && (
                    <TouchableOpacity
                      style={[styles.keyboardToolbarActionBtn, { backgroundColor: '#7C3AED' }]}
                      onPress={handleSaveTeacher}
                      disabled={teacherSubmitting}
                      activeOpacity={0.75}
                    >
                      {teacherSubmitting ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <Text style={styles.keyboardToolbarActionText}>Add Faculty ›</Text>
                      )}
                    </TouchableOpacity>
                  )}
                </View>
              )}

              {/* TEACHER / ADMIN MORPHING BOTTOM NAVIGATION BAR */}
              {!keyboardVisible && (
                <MorphingBottomBar
                  activeKey={teacherTab}
                  onSelect={(k) => setTeacherTab(k)}
                  items={[
                    { key: 'home', label: 'Home', renderIcon: (c, s) => <HomeTabIcon size={s} color={c} /> },
                    { key: 'early_out', label: 'Early Exit', renderIcon: (c, s) => <DepartureShieldIcon size={s} color={c} /> },
                    { key: 'notices', label: 'Notices', renderIcon: (c, s) => <MegaphoneNoticeIcon size={s} color={c} /> },
                    { key: 'timetable_mgmt', label: 'Routine', renderIcon: (c, s) => <ScheduleCalendarIcon size={s} color={c} /> },
                    { key: 'tests_mgmt', label: 'Grade', renderIcon: (c, s) => <GradeClipboardIcon size={s} color={c} /> },
                  ]}
                />
              )}

              {/* Left Sidebar Drawer for Teacher */}
              <SidebarDrawer
                isOpen={isSidebarOpen}
                onClose={() => setIsSidebarOpen(false)}
                role="teacher"
                userProfile={{
                  name: teacherData?.name,
                  subject: teacherData?.subject,
                  instituteName: instituteMeta?.name || instituteCode.toUpperCase(),
                  logoUrl: instituteMeta?.has_logo && instituteMeta?.logo_url ? `${SERVER_URL}${instituteMeta.logo_url}` : null,
                  phone: teacherData?.phone || phone,
                  isAdmin: !!teacherData?.is_payroll_admin,
                }}
                activeTab={teacherTab}
                onNavigate={(t) => {
                  if (t === 'leaves_mgmt') {
                    setFacultySubTab('leaves');
                    setTeacherTab('teachers_mgmt');
                    return;
                  }
                  setTeacherTab(t);
                }}
                onLogout={handleLogout}
                onTestSound={handleTestSound}
                onRefresh={onRefresh}
                onOpenBranding={() => {
                  setBrandingFirstTimePrompt(false);
                  setBrandingModalVisible(true);
                }}
                counts={{
                  classesGroup: instituteClasses.length,
                  students: allStudents.length,
                  teachers: teachersList.length,
                  punches: livePunches.length,
                  announcements: announcements.length,
                  classes: timetableSlots.length,
                  tests: teacherTests.length,
                }}
                permissions={{
                  billing: !!(teacherData?.is_payroll_admin || teacherData?.can_access_billing),
                  expenses: !!(teacherData?.is_payroll_admin || teacherData?.can_access_expenses),
                  enquiries: !!(teacherData?.is_payroll_admin || teacherData?.can_access_enquiries),
                }}
              />

              {/* ================= MODAL: EDIT TEST DETAILS ================= */}
              <Modal
                visible={!!editingTest}
                transparent={true}
                animationType="fade"
                onRequestClose={() => setEditingTest(null)}
              >
                <KeyboardAvoidingView
                  behavior={Platform.OS === 'ios' ? 'padding' : undefined}
                  style={{ flex: 1 }}
                >
                  <View style={styles.teacherModalBackdrop}>
                    <TouchableOpacity
                      style={StyleSheet.absoluteFillObject}
                      activeOpacity={1}
                      onPress={() => setEditingTest(null)}
                    />
                    <View style={[styles.teacherModalCard, { maxHeight: '85%' }]}>
                      <View style={styles.dropdownModalHeader}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.dropdownModalTitle}>Edit Test Details</Text>
                          <Text style={styles.dropdownModalSub}>Update title, subject, max marks, or date</Text>
                        </View>
                        <TouchableOpacity
                          style={styles.dropdownModalCloseBtn}
                          onPress={() => setEditingTest(null)}
                        >
                          <CloseIcon size={16} color="#64748B" />
                        </TouchableOpacity>
                      </View>

                      <ScrollView
                        style={{ marginTop: 12, flexShrink: 1 }}
                        contentContainerStyle={{ paddingBottom: 12 }}
                        keyboardShouldPersistTaps="handled"
                        nestedScrollEnabled={true}
                        showsVerticalScrollIndicator={true}
                      >
                        <Text style={styles.formLabel}>TEST TITLE *</Text>
                        <TextInput
                          style={styles.textInputFull}
                          placeholder="Test title"
                          value={editTestName}
                          onChangeText={setEditTestName}
                        />

                        <Text style={[styles.formLabel, { marginTop: 10 }]}>SUBJECT *</Text>
                        <TextInput
                          style={styles.textInputFull}
                          placeholder="Subject"
                          value={editTestSubject}
                          onChangeText={setEditTestSubject}
                        />

                        <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.formLabel}>MAX MARKS *</Text>
                            <TextInput
                              style={styles.textInputFull}
                              placeholder="100"
                              keyboardType="numeric"
                              value={editTestMaxMarks}
                              onChangeText={setEditTestMaxMarks}
                            />
                          </View>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.formLabel}>DATE (YYYY-MM-DD)</Text>
                            <TextInput
                              style={styles.textInputFull}
                              placeholder="2026-12-09"
                              value={editTestDate}
                              onChangeText={setEditTestDate}
                            />
                          </View>
                        </View>

                        <View style={{ marginTop: 10 }}>
                          <DropdownPicker
                            label="CLASS / BATCH *"
                            value={editTestGrade}
                            options={getClassDropdownOptions({ includeAll: true, ensureValue: editTestGrade })}
                            onSelect={setEditTestGrade}
                            placeholder="Select Class / Batch..."
                            searchable={instituteClasses.length > 6}
                          />
                        </View>

                        <View style={{ flexDirection: 'row', gap: 10, marginTop: 16 }}>
                          <TouchableOpacity
                            style={[styles.secondaryCancelBtn, { flex: 1 }]}
                            onPress={() => setEditingTest(null)}
                          >
                            <Text style={styles.secondaryCancelBtnText}>Cancel</Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={[styles.submitActionBtn, { flex: 2, marginTop: 0 }]}
                            onPress={handleUpdateTest}
                            disabled={editTestSubmitting}
                          >
                            {editTestSubmitting ? (
                              <ActivityIndicator color="#FFFFFF" />
                            ) : (
                              <Text style={styles.submitActionBtnText}>Save Changes</Text>
                            )}
                          </TouchableOpacity>
                        </View>
                      </ScrollView>
                    </View>
                  </View>
                </KeyboardAvoidingView>
              </Modal>

              {/* ================= MODAL: FULLSCREEN TIMETABLE IMAGE ================= */}
              <Modal
                visible={!!fullscreenTtImageUrl}
                transparent={true}
                animationType="fade"
                onRequestClose={() => setFullscreenTtImageUrl(null)}
              >
                <View style={{ flex: 1, backgroundColor: 'rgba(2,6,23,0.94)', justifyContent: 'center', alignItems: 'center', padding: 14 }}>
                  <TouchableOpacity
                    onPress={() => setFullscreenTtImageUrl(null)}
                    style={{
                      position: 'absolute',
                      top: 42,
                      right: 18,
                      zIndex: 10,
                      backgroundColor: 'rgba(255,255,255,0.18)',
                      borderRadius: 20,
                      paddingHorizontal: 14,
                      paddingVertical: 8,
                    }}
                  >
                    <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 13 }}>Close ✕</Text>
                  </TouchableOpacity>
                  {fullscreenTtImageUrl && (
                    <Image
                      source={{ uri: fullscreenTtImageUrl }}
                      style={{ width: '100%', height: '82%' }}
                      resizeMode="contain"
                    />
                  )}
                </View>
              </Modal>

              {/* ================= MODAL: STUDENT CUMULATIVE GROWTH ================= */}
              <Modal
                visible={cumModalVisible}
                transparent={true}
                animationType="fade"
                onRequestClose={() => setCumModalVisible(false)}
              >
                <View style={styles.teacherModalBackdrop}>
                  <TouchableOpacity
                    style={StyleSheet.absoluteFillObject}
                    activeOpacity={1}
                    onPress={() => setCumModalVisible(false)}
                  />
                  <View style={[styles.teacherModalCard, { maxHeight: '85%' }]}>
                    <View style={styles.dropdownModalHeader}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.dropdownModalTitle} numberOfLines={1}>
                          {cumModalStudent ? `${cumModalStudent.name} (#${cumModalStudent.student_id})` : 'Student Progress'}
                        </Text>
                        <Text style={styles.dropdownModalSub}>
                          Cumulative Tracking Test 1 → Test 2 → Test 3
                        </Text>
                      </View>
                      <TouchableOpacity
                        style={styles.dropdownModalCloseBtn}
                        onPress={() => setCumModalVisible(false)}
                      >
                        <CloseIcon size={16} color="#64748B" />
                      </TouchableOpacity>
                    </View>

                    <ScrollView
                      style={{ marginTop: 12, flexShrink: 1 }}
                      contentContainerStyle={{ paddingBottom: 16 }}
                      nestedScrollEnabled={true}
                      showsVerticalScrollIndicator={true}
                    >
                      {cumModalLoading ? (
                        <View style={{ paddingVertical: 12 }}>
                          <SkeletonCardList count={3} />
                          <Text style={{ fontSize: 12, color: '#64748B', marginTop: 8, textAlign: 'center' }}>
                            Loading cumulative progression...
                          </Text>
                        </View>
                      ) : !cumModalData || !Array.isArray(cumModalData.timeline) || cumModalData.timeline.length === 0 ? (
                        <View style={{ paddingVertical: 32, alignItems: 'center' }}>
                          <GradeClipboardIcon size={36} color="#CBD5E1" />
                          <Text style={[styles.emptyTitle, { marginTop: 10 }]}>No Test Results Yet</Text>
                          <Text style={styles.emptyDesc}>
                            No published test scores recorded for this student yet.
                          </Text>
                        </View>
                      ) : (
                        <View style={{ paddingBottom: 8 }}>
                          {/* Summary Cards */}
                          <View style={styles.statGrid}>
                            <View style={styles.statBox}>
                              <Text
                                style={[
                                  styles.statValue,
                                  { color: (cumModalData.overall_improvement || 0) >= 0 ? '#059669' : '#DC2626' },
                                ]}
                              >
                                {(cumModalData.overall_improvement || 0) >= 0
                                  ? `+${cumModalData.overall_improvement || 0}%`
                                  : `${cumModalData.overall_improvement}%`}
                              </Text>
                              <Text style={styles.statLabel}>Growth</Text>
                            </View>
                            <View style={styles.statBox}>
                              <Text style={styles.statValue}>{cumModalData.average_percentage}%</Text>
                              <Text style={styles.statLabel}>Average</Text>
                            </View>
                            <View style={styles.statBox}>
                              <Text style={[styles.statValue, { color: '#7C3AED' }]}>{cumModalData.highest_percentage}%</Text>
                              <Text style={styles.statLabel}>Best</Text>
                            </View>
                            <View style={styles.statBox}>
                              <Text style={[styles.statValue, { color: '#0F172A' }]}>{cumModalData.total_tests}</Text>
                              <Text style={styles.statLabel}>Tests</Text>
                            </View>
                          </View>

                          {/* Progression Stepper */}
                          {cumModalData.timeline.length > 0 && (
                            <View style={styles.stepperContainer}>
                              <Text style={styles.stepperTitle}>Cumulative Progression Timeline</Text>
                              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                                <View style={[styles.stepperRow, { gap: 14, paddingHorizontal: 4 }]}>
                                  {cumModalData.timeline.map((item, idx) => (
                                    <View key={item.test_id} style={styles.stepItem}>
                                      <View
                                        style={[
                                          styles.stepCircle,
                                          idx === cumModalData.timeline.length - 1 && styles.stepCircleActive,
                                        ]}
                                      >
                                        <Text
                                          style={[
                                            styles.stepCircleText,
                                            idx === cumModalData.timeline.length - 1 && { color: '#FFFFFF' },
                                          ]}
                                        >
                                          {item.percentage}%
                                        </Text>
                                      </View>
                                      <Text style={styles.stepLabel}>T{item.test_index}</Text>
                                      {idx > 0 ? (
                                        <View
                                          style={[
                                            styles.stepDeltaBadge,
                                            item.delta_from_previous < 0 && { backgroundColor: '#FEE2E2' },
                                          ]}
                                        >
                                          <Text
                                            style={[
                                              styles.stepDeltaText,
                                              item.delta_from_previous < 0 && { color: '#DC2626' },
                                            ]}
                                          >
                                            {item.delta_from_previous >= 0
                                              ? `+${item.delta_from_previous}%`
                                              : `${item.delta_from_previous}%`}
                                          </Text>
                                        </View>
                                      ) : (
                                        <Text style={{ fontSize: 9, color: '#94A3B8', marginTop: 2 }}>Base</Text>
                                      )}
                                    </View>
                                  ))}
                                </View>
                              </ScrollView>
                            </View>
                          )}

                          {/* Test Scorecards */}
                          <Text style={[styles.sectionHeading, { marginTop: 16, marginBottom: 8, fontSize: 13 }]}>
                            Test-by-Test Scorecards
                          </Text>
                          {cumModalData.timeline.map((t) => (
                            <View key={t.test_id} style={styles.testScoreCard}>
                              <View style={styles.testCardTop}>
                                <View style={{ flex: 1, marginRight: 8 }}>
                                  <Text style={[styles.testNameText, { fontSize: 13 }]}>{t.test_name}</Text>
                                  <Text style={styles.testSubjectText}>
                                    {t.subject} • {t.test_date || 'Recent'}
                                  </Text>
                                </View>
                                <View style={styles.scorePill}>
                                  <Text style={styles.scorePillMain}>{t.marks_obtained}/{t.max_marks}</Text>
                                  <Text style={styles.scorePillPct}>{t.percentage}%</Text>
                                </View>
                              </View>
                              {t.remarks ? (
                                <View style={styles.remarksBox}>
                                  <Text style={styles.remarksLabel}>Teacher Note: </Text>
                                  <Text style={styles.remarksText}>{t.remarks}</Text>
                                </View>
                              ) : null}
                            </View>
                          ))}
                        </View>
                      )}
                    </ScrollView>
                  </View>
                </View>
              </Modal>

              <InstituteBrandingModal
                visible={brandingModalVisible}
                serverUrl={SERVER_URL}
                instituteCode={instituteCode}
                instituteMeta={instituteMeta}
                teacherToken={teacherSessionToken}
                isFirstTimePrompt={brandingFirstTimePrompt}
                onSaved={async (updatedMeta) => {
                  if (updatedMeta) setInstituteMeta(updatedMeta);
                  const cleanCode = (instituteCode || '').trim().toLowerCase();
                  if (cleanCode) {
                    try { await AsyncStorage.setItem(`@branding_prompted_${cleanCode}`, '1'); } catch (e) {}
                  }
                  setBrandingFirstTimePrompt(false);
                  setBrandingModalVisible(false);
                }}
                onSkipOrClose={async () => {
                  const cleanCode = (instituteCode || '').trim().toLowerCase();
                  if (cleanCode) {
                    try { await AsyncStorage.setItem(`@branding_prompted_${cleanCode}`, '1'); } catch (e) {}
                  }
                  setBrandingFirstTimePrompt(false);
                  setBrandingModalVisible(false);
                }}
              />
            </View>
          )}
        </View>
        </KeyboardAvoidingView>
      )}

      {/* Full-Screen 5-Minute Vibrating Early Exit Alarm (ONLY when logged in as Parent) */}
      {isLoggedIn && activeRole === 'parent' && (
        <EarlyExitAlarmModal
          alarmEvent={earlyExitAlarm}
          onAcknowledge={acknowledgeEarlyExitAlarm}
        />
      )}

      {/* Plasma-Inspired Biometric Detail Bottom Sheet (Admin, Faculty & Parent) */}
      <PunchDetailBottomSheet
        visible={!!detailSheetPunch}
        punch={detailSheetPunch}
        studentName={selectedStudent?.name}
        role={
          activeRole === 'teacher'
            ? teacherData?.is_payroll_admin
              ? 'admin'
              : 'faculty'
            : 'parent'
        }
        onClose={() => setDetailSheetPunch(null)}
        onTriggerEarlyExit={(punch) => {
          setEarlyOutStudentId(String(punch?.student_id || ''));
          setTeacherTab('early_out');
        }}
      />

      <MaskedDocumentPreviewModal
        loading={docLoading}
        preview={docPreview}
        onClose={() => setDocPreview(null)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#4338CA',
  },
  loginWrapper: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  heroSection: {
    backgroundColor: '#4338CA',
    paddingTop: 32,
    paddingBottom: 48,
    paddingHorizontal: 24,
    alignItems: 'center',
    borderBottomLeftRadius: 32,
    borderBottomRightRadius: 32,
  },
  logoCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  heroTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: -0.5,
  },
  heroSubtitle: {
    fontSize: 12,
    color: '#C7D2FE',
    marginTop: 6,
  },
  loginCard: {
    backgroundColor: '#FFFFFF',
    marginHorizontal: 20,
    marginTop: -24,
    borderRadius: 24,
    padding: 24,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.08,
    shadowRadius: 16,
    elevation: 4,
    marginBottom: 30,
  },
  cardHeader: {
    fontSize: 20,
    fontWeight: '800',
    color: '#1E293B',
  },
  cardSubHeader: {
    fontSize: 13,
    color: '#64748B',
    marginTop: 2,
    marginBottom: 8,
  },
  inputContainer: {
    marginBottom: 16,
  },
  fieldLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
    letterSpacing: 0.5,
    marginBottom: 6,
  },
  textInputFull: {
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14,
    fontWeight: '600',
    color: '#0F172A',
  },
  phoneInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 12,
  },
  countryPill: {
    backgroundColor: '#EEF2FF',
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#C7D2FE',
    marginRight: 8,
  },
  countryPillText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#4338CA',
  },
  textInput: {
    flex: 1,
    paddingVertical: 12,
    fontSize: 16,
    fontWeight: '600',
    color: '#0F172A',
  },
  signInButton: {
    backgroundColor: '#4F46E5',
    paddingVertical: 15,
    borderRadius: 14,
    alignItems: 'center',
    marginTop: 8,
    shadowColor: '#4F46E5',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 3,
  },
  signInButtonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  privacyLinkContainer: {
    marginTop: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  privacyLinkText: {
    fontSize: 13,
    color: '#64748B',
    fontWeight: '600',
    textDecorationLine: 'underline',
  },

  /* DASHBOARD WRAPPER & HEADER */
  dashboardWrapper: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  dashboardHeader: {
    backgroundColor: '#4338CA',
    paddingHorizontal: 20,
    paddingTop: Platform.OS === 'android' ? 44 : 24,
    paddingBottom: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    minWidth: 0,
    overflow: 'hidden',
    marginRight: 8,
  },
  hamburgerBtn: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  navMenuBtnSmall: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: '#EEF2FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#EEF2FF',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
    overflow: 'hidden',
  },
  avatarInitial: {
    fontSize: 18,
    fontWeight: '800',
    color: '#4338CA',
  },
  headerStudentName: {
    fontSize: 17,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  headerGradeText: {
    fontSize: 12,
    color: '#C7D2FE',
    marginTop: 2,
  },
  soundBtn: {
    backgroundColor: 'rgba(255,255,255,0.18)',
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoutBtn: {
    backgroundColor: 'rgba(255,255,255,0.18)',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: 10,
  },
  logoutBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },

  /* FEATURE TOP NAV BAR */
  featureTopNav: {
    backgroundColor: '#FFFFFF',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  backBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#EEF2FF',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 8,
  },
  backBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#4338CA',
  },
  featureTopNavTitle: {
    flex: 1,
    fontSize: 16,
    fontWeight: '800',
    color: '#0F172A',
    textAlign: 'center',
    marginHorizontal: 8,
  },

  /* SUB-PAGE MODERN APP BAR */
  subPageNavBar: {
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'android' ? 36 : 14,
    paddingBottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    elevation: 3,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
  },
  subPageNavSideLeft: {
    width: 80,
    alignItems: 'flex-start',
    justifyContent: 'center',
  },
  subPageNavSideRight: {
    width: 80,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  subPageBackPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#EEF2FF',
    height: 36,
    paddingHorizontal: 12,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#C7D2FE',
  },
  subPageBackText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#4338CA',
    marginLeft: 3,
  },
  subPageTitleBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  subPageNavTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0F172A',
    letterSpacing: -0.3,
    textAlign: 'center',
  },
  subPageMenuPill: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },

  /* MULTI-STUDENT TABS */
  tabsScroll: {
    backgroundColor: '#3730A3',
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  tabItem: {
    paddingVertical: 5,
    paddingHorizontal: 12,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.12)',
    marginRight: 8,
  },
  activeTabItem: {
    backgroundColor: '#FFFFFF',
  },
  tabText: {
    fontSize: 12,
    color: '#C7D2FE',
    fontWeight: '600',
  },
  activeTabText: {
    color: '#312E81',
    fontWeight: '700',
  },

  /* ICON-BASED HOME SCREEN */
  homeScrollContent: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 24,
  },
  sectionHeaderRow: {
    marginTop: 18,
    marginBottom: 12,
  },
  homeSectionTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0F172A',
  },
  homeSectionSubtitle: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 1,
  },
  iconGridContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 12,
  },
  gridTile: {
    width: '48%',
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 6,
    elevation: 2,
    marginBottom: 4,
  },
  tileIconContainer: {
    width: 46,
    height: 46,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  tileEmoji: {
    fontSize: 22,
  },
  tilePillRow: {
    marginBottom: 6,
  },
  tileBadgeGreen: {
    fontSize: 9,
    fontWeight: '800',
    color: '#059669',
    backgroundColor: '#DCFCE7',
    paddingVertical: 2,
    paddingHorizontal: 6,
    borderRadius: 6,
    alignSelf: 'flex-start',
  },
  tileBadgeAmber: {
    fontSize: 9,
    fontWeight: '800',
    color: '#D97706',
    backgroundColor: '#FEF3C7',
    paddingVertical: 2,
    paddingHorizontal: 6,
    borderRadius: 6,
    alignSelf: 'flex-start',
  },
  tileBadgeBlue: {
    fontSize: 9,
    fontWeight: '800',
    color: '#0284C7',
    backgroundColor: '#E0F2FE',
    paddingVertical: 2,
    paddingHorizontal: 6,
    borderRadius: 6,
    alignSelf: 'flex-start',
  },
  tileBadgeEmerald: {
    fontSize: 9,
    fontWeight: '800',
    color: '#059669',
    backgroundColor: '#DCFCE7',
    paddingVertical: 2,
    paddingHorizontal: 6,
    borderRadius: 6,
    alignSelf: 'flex-start',
  },
  tileBadgeRed: {
    fontSize: 9,
    fontWeight: '800',
    color: '#DC2626',
    backgroundColor: '#FEE2E2',
    paddingVertical: 2,
    paddingHorizontal: 6,
    borderRadius: 6,
    alignSelf: 'flex-start',
  },
  tileBadgePurple: {
    fontSize: 9,
    fontWeight: '800',
    color: '#7C3AED',
    backgroundColor: '#EDE9FE',
    paddingVertical: 2,
    paddingHorizontal: 6,
    borderRadius: 6,
    alignSelf: 'flex-start',
  },
  tileTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 4,
  },
  tileSubtitle: {
    fontSize: 11,
    color: '#64748B',
    lineHeight: 15,
    minHeight: 30,
  },
  tileActionLink: {
    fontSize: 12,
    fontWeight: '700',
    marginTop: 8,
  },

  /* TEACHER OVERVIEW CARD */
  teacherOverviewCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 18,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 6,
    elevation: 2,
  },
  teacherOverviewTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0F172A',
  },
  teacherOverviewSub: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 3,
    marginBottom: 14,
    lineHeight: 16,
  },
  teacherStatsGrid: {
    flexDirection: 'row',
    gap: 8,
  },
  teacherStatItem: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  teacherStatVal: {
    fontSize: 17,
    fontWeight: '800',
    color: '#4F46E5',
  },
  teacherStatLbl: {
    fontSize: 10,
    fontWeight: '700',
    color: '#64748B',
    marginTop: 2,
  },
  statCountHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  statLinkArrow: {
    fontSize: 14,
    fontWeight: '800',
    color: '#4F46E5',
  },
  statHintText: {
    fontSize: 9,
    fontWeight: '700',
    color: '#4F46E5',
    marginTop: 3,
  },

  /* TODAY STATUS CARD */
  todayCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    elevation: 2,
  },
  todayCardContent: {
    flex: 1,
    paddingRight: 10,
  },
  todayCardLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#94A3B8',
    letterSpacing: 0.6,
  },
  todayStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
    gap: 6,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  dotGreen: {
    backgroundColor: '#10B981',
  },
  dotRed: {
    backgroundColor: '#EF4444',
  },
  dotAmber: {
    backgroundColor: '#F59E0B',
  },
  dotGray: {
    backgroundColor: '#94A3B8',
  },
  todayStatusText: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F172A',
  },
  todaySubText: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 3,
  },
  todayBadge: {
    width: 46,
    height: 46,
    borderRadius: 14,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },

  /* BOTTOM NAVIGATION BAR */
  bottomNav: {
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
    paddingVertical: 8,
    paddingBottom: Platform.OS === 'ios' ? 24 : 14,
  },
  navItem: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 2,
    flex: 1,
  },
  navEmoji: {
    fontSize: 18,
    color: '#94A3B8',
  },
  navEmojiActive: {
    transform: [{ scale: 1.15 }],
  },
  navText: {
    fontSize: 10,
    fontWeight: '600',
    color: '#94A3B8',
    marginTop: 2,
  },
  navTextActive: {
    color: '#4338CA',
    fontWeight: '800',
  },

  /* LIST CONTENT */
  listContent: {
    paddingHorizontal: 16,
    paddingBottom: 40,
    paddingTop: 8,
  },
  liveStatusBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    marginTop: 10,
    marginBottom: 4,
  },
  liveIndicatorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  livePulseDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#10B981',
  },
  liveIndicatorText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#64748B',
    letterSpacing: 0.6,
  },
  refreshBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EEF2FF',
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#C7D2FE',
  },
  refreshBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#4F46E5',
    marginLeft: 4,
  },
  dateHeaderContainer: {
    backgroundColor: '#EEF2FF',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 8,
    marginTop: 10,
    marginBottom: 6,
    alignSelf: 'flex-start',
  },
  dateHeaderText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#4338CA',
  },
  logCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  earlyExitCard: {
    borderColor: '#FCA5A5',
    backgroundColor: '#FFF7ED',
  },
  logInfo: {
    flex: 1,
    marginLeft: 12,
  },
  logRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  logTime: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
  },
  badge: {
    paddingVertical: 3,
    paddingHorizontal: 7,
    borderRadius: 6,
  },
  badgeEntry: {
    backgroundColor: '#DCFCE7',
  },
  badgeExit: {
    backgroundColor: '#FEE2E2',
  },
  badgeText: {
    fontSize: 10,
    fontWeight: '800',
  },
  badgeTextEntry: {
    color: '#166534',
  },
  badgeTextExit: {
    color: '#991B1B',
  },
  badgeEarlyExit: {
    backgroundColor: '#FEE2E2',
    paddingVertical: 3,
    paddingHorizontal: 6,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#FCA5A5',
  },
  badgeTextEarlyExit: {
    color: '#DC2626',
    fontSize: 10,
    fontWeight: '800',
  },
  earlyReasonBox: {
    flexDirection: 'row',
    marginTop: 4,
    backgroundColor: '#FEF3C7',
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 6,
  },
  earlyReasonLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#92400E',
  },
  earlyReasonText: {
    fontSize: 11,
    color: '#92400E',
    fontWeight: '600',
    flex: 1,
  },
  logSubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 4,
  },
  deviceLabel: {
    fontSize: 11,
    color: '#94A3B8',
  },

  /* SUBHEADERS */
  subHeaderBox: {
    marginVertical: 10,
  },
  subHeaderTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#1E293B',
  },
  subHeaderDesc: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },

  /* ANNOUNCEMENTS */
  announcementCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  annCardHoliday: {
    borderColor: '#A7F3D0',
    backgroundColor: '#F0FDF4',
  },
  annCardReschedule: {
    borderColor: '#FED7AA',
    backgroundColor: '#FFFBEB',
  },
  annTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  categoryPill: {
    backgroundColor: '#EEF2FF',
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 6,
  },
  pillHoliday: {
    backgroundColor: '#DCFCE7',
  },
  pillReschedule: {
    backgroundColor: '#FEF3C7',
  },
  pillExam: {
    backgroundColor: '#E0E7FF',
  },
  categoryPillText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#1E293B',
  },
  datePill: {
    backgroundColor: 'rgba(0,0,0,0.04)',
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 6,
  },
  datePillText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#475569',
  },
  annTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 4,
  },
  annDesc: {
    fontSize: 13,
    color: '#334155',
    lineHeight: 18,
  },
  annMeta: {
    fontSize: 11,
    color: '#94A3B8',
    marginTop: 8,
    fontWeight: '600',
  },

  /* TIMETABLE */
  daySelectorScroll: {
    backgroundColor: '#FFFFFF',
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  dayPill: {
    paddingVertical: 6,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    marginRight: 6,
  },
  dayPillActive: {
    backgroundColor: '#4F46E5',
  },
  dayPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#475569',
  },
  dayPillTextActive: {
    color: '#FFFFFF',
  },
  timetableCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 16,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 3,
  },
  ttHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  timeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EEF2FF',
    borderRadius: 8,
    paddingVertical: 4,
    paddingHorizontal: 9,
    borderWidth: 1,
    borderColor: '#C7D2FE',
  },
  timeBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#4338CA',
    marginLeft: 5,
  },
  roomBadge: {
    backgroundColor: '#F1F5F9',
    borderRadius: 8,
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  roomBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
  },
  ttSubjectText: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
    lineHeight: 21,
    marginBottom: 6,
  },
  ttMetaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    alignItems: 'center',
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#F8FAFC',
  },
  ttMetaItem: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  ttMetaLabel: {
    fontSize: 12,
    color: '#64748B',
    fontWeight: '600',
  },
  ttMetaVal: {
    fontSize: 12,
    color: '#334155',
    fontWeight: '700',
  },
  ttDeleteBtn: {
    backgroundColor: '#FEE2E2',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
  },
  ttDeleteBtnText: {
    color: '#DC2626',
    fontWeight: '700',
    fontSize: 11,
  },

  /* CUMULATIVE TESTS */
  cumulativeHeaderCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 10,
    elevation: 2,
  },
  cumulativeCardTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#1E293B',
  },
  cumulativeCardSub: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
    marginBottom: 12,
  },
  statGrid: {
    flexDirection: 'row',
    gap: 8,
  },
  statBox: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  statValue: {
    fontSize: 16,
    fontWeight: '800',
    color: '#4338CA',
  },
  statLabel: {
    fontSize: 9,
    fontWeight: '700',
    color: '#64748B',
    marginTop: 2,
    textAlign: 'center',
  },
  stepperContainer: {
    marginTop: 16,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  stepperTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#475569',
    marginBottom: 10,
  },
  stepperRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
  },
  stepItem: {
    alignItems: 'center',
  },
  stepCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#EEF2FF',
    borderWidth: 2,
    borderColor: '#C7D2FE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepCircleActive: {
    backgroundColor: '#4338CA',
    borderColor: '#312E81',
  },
  stepCircleText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#4338CA',
  },
  stepLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
    marginTop: 4,
  },
  stepDeltaBadge: {
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 4,
    marginTop: 2,
  },
  stepDeltaText: {
    fontSize: 9,
    fontWeight: '800',
    color: '#166534',
  },
  testScoreCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  testCardTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  testNameText: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
  },
  testSubjectText: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  scorePill: {
    backgroundColor: '#EEF2FF',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 10,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#C7D2FE',
  },
  scorePillMain: {
    fontSize: 14,
    fontWeight: '800',
    color: '#4338CA',
  },
  scorePillPct: {
    fontSize: 11,
    fontWeight: '700',
    color: '#6366F1',
  },
  testDeltaRow: {
    marginTop: 6,
  },
  testDeltaLabel: {
    fontSize: 11,
    fontWeight: '700',
  },
  deltaUp: {
    color: '#16A34A',
  },
  deltaDown: {
    color: '#DC2626',
  },
  remarksBox: {
    marginTop: 8,
    backgroundColor: '#F8FAFC',
    padding: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  remarksLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
  },
  remarksText: {
    fontSize: 12,
    color: '#334155',
    marginTop: 2,
  },

  /* TEACHER PORTAL FORMS */
  formCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 12,
  },
  formCardTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F172A',
  },
  formCardDesc: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
    marginBottom: 14,
    lineHeight: 16,
  },
  formLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
    letterSpacing: 0.5,
    marginBottom: 6,
  },
  studentPill: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    marginRight: 6,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  studentPillActive: {
    backgroundColor: '#4F46E5',
    borderColor: '#4338CA',
  },
  studentPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#475569',
  },
  studentPillTextActive: {
    color: '#FFFFFF',
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 8,
  },
  reasonChip: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  reasonChipActive: {
    backgroundColor: '#EEF2FF',
    borderColor: '#4F46E5',
  },
  reasonChipText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#475569',
  },
  reasonChipTextActive: {
    color: '#4F46E5',
    fontWeight: '700',
  },
  submitActionBtn: {
    backgroundColor: '#4F46E5',
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 16,
  },
  submitActionBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  /* TEST GRADING CARD & ROWS */
  gradingHeaderTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    marginBottom: 10,
  },
  doneBtnPill: {
    backgroundColor: '#F1F5F9',
    paddingVertical: 5,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    alignSelf: 'flex-start',
    marginLeft: 8,
  },
  doneBtnText: {
    color: '#475569',
    fontWeight: '700',
    fontSize: 12,
  },
  gradeColumnsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: '#F8FAFC',
    borderRadius: 8,
    marginBottom: 8,
  },
  columnLabelText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#64748B',
    letterSpacing: 0.5,
  },
  studentGradeCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 12,
    marginBottom: 10,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 3,
    elevation: 1,
  },
  studentGradeTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
  },
  gradeAvatarBox: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: '#EEF2FF',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 8,
  },
  gradeAvatarInitial: {
    fontSize: 12,
    fontWeight: '800',
    color: '#4F46E5',
  },
  stGradeName: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F172A',
  },
  gradeInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  remarksInput: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1.2,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 13,
    color: '#0F172A',
    height: 42,
  },
  marksInput: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1.2,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    textAlign: 'center',
    fontWeight: '800',
    fontSize: 15,
    color: '#0F172A',
    height: 42,
  },
  studentGradeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  gradeActionBtn: {
    backgroundColor: '#EEF2FF',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#C7D2FE',
  },
  gradeActionBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#4F46E5',
  },

  /* EMPTY STATES */
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 40,
    paddingHorizontal: 20,
  },
  emptyIcon: {
    fontSize: 36,
    marginBottom: 8,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#334155',
    marginBottom: 4,
  },
  emptyDesc: {
    fontSize: 12,
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 16,
  },
  sectionHeading: {
    fontSize: 15,
    fontWeight: '800',
    color: '#1E293B',
  },

  /* DROPDOWN PICKER STYLES */
  dropdownLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: '#475569',
    letterSpacing: 0.5,
    marginBottom: 6,
  },
  dropdownTrigger: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 3,
    elevation: 1,
  },
  dropdownTriggerActive: {
    borderColor: '#4F46E5',
    backgroundColor: '#F5F3FF',
  },
  dropdownTriggerText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
  },
  dropdownPlaceholderText: {
    color: '#64748B',
    fontWeight: '500',
  },
  dropdownTriggerSubText: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 1,
  },
  dropdownChevronBox: {
    width: 26,
    height: 26,
    borderRadius: 6,
    backgroundColor: '#EEF2FF',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 8,
  },
  dropdownModalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'flex-end',
  },
  dropdownModalContent: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingTop: 18,
    paddingHorizontal: 18,
    paddingBottom: Platform.OS === 'android' ? 24 : 36,
    maxHeight: '80%',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.15,
    shadowRadius: 12,
    elevation: 20,
  },
  dropdownModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  dropdownModalTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F172A',
  },
  dropdownModalSub: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 1,
  },
  dropdownModalCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dropdownSearchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginTop: 12,
    marginBottom: 6,
  },
  dropdownSearchInput: {
    flex: 1,
    fontSize: 13,
    color: '#0F172A',
    padding: 0,
  },
  dropdownEmptyBox: {
    paddingVertical: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dropdownOptionItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 12,
    marginVertical: 2,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  dropdownOptionItemSelected: {
    backgroundColor: '#EEF2FF',
    borderColor: '#C7D2FE',
  },
  dropdownOptionText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#1E293B',
  },
  dropdownOptionTextSelected: {
    color: '#4338CA',
    fontWeight: '800',
  },
  dropdownOptionSubText: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
  },
  dropdownOptionSubTextSelected: {
    color: '#6366F1',
  },
  dropdownBadge: {
    backgroundColor: '#E0E7FF',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    marginRight: 8,
  },
  dropdownBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#4338CA',
  },
  dropdownCheckCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#4F46E5',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 8,
  },
  dropdownRadioEmpty: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    marginLeft: 8,
  },

  /* LEFT SIDEBAR DRAWER STYLES */
  drawerOverlay: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: 'rgba(15, 23, 42, 0.6)',
  },
  drawerBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  drawerContainer: {
    width: '82%',
    maxWidth: 320,
    height: '100%',
    backgroundColor: '#FFFFFF',
    shadowColor: '#000',
    shadowOffset: { width: 4, height: 0 },
    shadowOpacity: 0.25,
    shadowRadius: 16,
    elevation: 20,
    display: 'flex',
    flexDirection: 'column',
  },
  drawerHeader: {
    backgroundColor: '#4338CA',
    paddingTop: Platform.OS === 'android' ? 44 : 32,
    paddingBottom: 20,
    paddingHorizontal: 18,
  },
  drawerHeaderTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  drawerRoleBadge: {
    backgroundColor: 'rgba(255, 255, 255, 0.18)',
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 6,
  },
  drawerRoleBadgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  drawerCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: 'rgba(255, 255, 255, 0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  drawerProfileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  drawerAvatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 3,
  },
  drawerAvatarText: {
    fontSize: 20,
    fontWeight: '900',
    color: '#4338CA',
  },
  drawerProfileName: {
    fontSize: 17,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  drawerProfileSub: {
    fontSize: 12,
    color: '#C7D2FE',
    marginTop: 2,
  },
  drawerProfilePhone: {
    fontSize: 11,
    color: '#A5B4FC',
    marginTop: 3,
  },
  drawerBody: {
    flex: 1,
    paddingHorizontal: 14,
    paddingTop: 14,
  },
  drawerSectionLabel: {
    fontSize: 10,
    fontWeight: '800',
    color: '#94A3B8',
    letterSpacing: 0.8,
    marginBottom: 8,
    marginTop: 6,
    paddingHorizontal: 6,
  },
  drawerStudentSelector: {
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 10,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  drawerStudentItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: 8,
  },
  drawerStudentItemActive: {
    backgroundColor: '#EEF2FF',
  },
  drawerStudentItemText: {
    fontSize: 13,
    color: '#334155',
    fontWeight: '600',
  },
  drawerStudentItemTextActive: {
    color: '#4338CA',
    fontWeight: '800',
  },
  drawerNavItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: 12,
    marginBottom: 4,
  },
  drawerNavItemActive: {
    backgroundColor: '#EEF2FF',
  },
  drawerNavIconBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  drawerNavText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#1E293B',
  },
  drawerNavTextActive: {
    color: '#4338CA',
    fontWeight: '800',
  },
  drawerNavSubText: {
    fontSize: 10,
    color: '#64748B',
    marginTop: 1,
  },
  drawerNavArrow: {
    fontSize: 16,
    color: '#94A3B8',
    fontWeight: '700',
  },
  drawerBadgeAmber: {
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 10,
    marginRight: 6,
  },
  drawerBadgeAmberText: {
    color: '#D97706',
    fontSize: 10,
    fontWeight: '800',
  },
  drawerBadgeRed: {
    backgroundColor: '#FEE2E2',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 10,
    marginRight: 6,
  },
  drawerBadgeRedText: {
    color: '#DC2626',
    fontSize: 10,
    fontWeight: '800',
  },
  drawerBadgeBlue: {
    backgroundColor: '#E0F2FE',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 10,
    marginRight: 6,
  },
  drawerBadgeBlueText: {
    color: '#0284C7',
    fontSize: 10,
    fontWeight: '800',
  },
  drawerBadgePurple: {
    backgroundColor: '#EDE9FE',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 10,
    marginRight: 6,
  },
  drawerBadgePurpleText: {
    color: '#7C3AED',
    fontSize: 10,
    fontWeight: '800',
  },
  drawerDivider: {
    height: 1,
    backgroundColor: '#E2E8F0',
    marginVertical: 10,
  },
  drawerActionItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderRadius: 10,
  },
  drawerActionText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#334155',
  },
  drawerLogoutBar: {
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 8,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
  },
  drawerLogoutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 12,
    paddingVertical: 11,
    paddingHorizontal: 14,
  },
  drawerLogoutBtnText: {
    color: '#DC2626',
    fontSize: 13,
    fontWeight: '800',
  },
  drawerFooter: {
    paddingTop: 10,
    paddingBottom: Platform.OS === 'android' ? 22 : 28,
    paddingHorizontal: 16,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  drawerStatusDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: '#10B981',
    marginRight: 6,
  },
  drawerFooterText: {
    fontSize: 11,
    color: '#059669',
    fontWeight: '700',
  },
  drawerVersionText: {
    fontSize: 10,
    color: '#94A3B8',
    fontWeight: '600',
  },

  /* KEYBOARD ACTION TOOLBAR */
  keyboardToolbar: {
    backgroundColor: '#1E1B4B',
    paddingHorizontal: 16,
    paddingVertical: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: '#4338CA',
    elevation: 25,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -3 },
    shadowOpacity: 0.25,
    shadowRadius: 6,
  },
  keyboardToolbarDismissBtn: {
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
  },
  keyboardToolbarDismissText: {
    color: '#E0E7FF',
    fontSize: 13,
    fontWeight: '700',
  },
  keyboardToolbarActionBtn: {
    backgroundColor: '#4F46E5',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 8,
    flexDirection: 'row',
    alignItems: 'center',
  },
  keyboardToolbarActionText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },

  /* ADDED TEACHER PORTAL & TEST EDIT/DELETE STYLES */
  drawerBadgeGreen: {
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 10,
    marginRight: 6,
  },
  drawerBadgeGreenText: {
    color: '#059669',
    fontSize: 10,
    fontWeight: '800',
  },
  teacherStatsGridWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 8,
  },
  teacherStatBox3Col: {
    width: '31%',
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 6,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  toggleFormPill: {
    backgroundColor: '#EEF2FF',
    paddingVertical: 5,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#C7D2FE',
  },
  toggleFormPillText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#4338CA',
  },
  secondaryCancelBtn: {
    backgroundColor: '#F1F5F9',
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  secondaryCancelBtnText: {
    color: '#475569',
    fontSize: 14,
    fontWeight: '700',
  },
  searchBoxWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginBottom: 14,
    gap: 8,
  },
  searchBoxInput: {
    flex: 1,
    fontSize: 13,
    color: '#0F172A',
    padding: 0,
  },
  directoryCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  directoryCardTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  directoryTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
  },
  directorySub: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 4,
  },
  idPill: {
    backgroundColor: '#EEF2FF',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  idPillText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#4338CA',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  appStatusPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  appStatusConnected: {
    backgroundColor: '#DCFCE7',
  },
  appStatusPending: {
    backgroundColor: '#FEF3C7',
  },
  appStatusText: {
    fontSize: 10,
    fontWeight: '800',
  },
  appStatusConnectedText: {
    color: '#166534',
  },
  appStatusPendingText: {
    color: '#92400E',
  },
  cardActionRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  testCardActionRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  cardActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
  },
  cardActionBtnIndigo: {
    backgroundColor: '#EEF2FF',
    borderColor: '#C7D2FE',
  },
  cardActionBtnBlue: {
    backgroundColor: '#E0F2FE',
    borderColor: '#BAE6FD',
  },
  cardActionBtnRed: {
    backgroundColor: '#FEE2E2',
    borderColor: '#FECACA',
  },
  cardActionBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  gradePctChip: {
    backgroundColor: '#EEF2FF',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#C7D2FE',
  },
  gradePctChipText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#4338CA',
  },
  clearScoreBtn: {
    backgroundColor: '#FEE2E2',
    padding: 5,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  teacherModalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.6)',
    justifyContent: 'center',
    padding: 16,
  },
  teacherModalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 18,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.2,
    shadowRadius: 16,
    elevation: 20,
  },
  unenrolledEnrollPill: {
    backgroundColor: '#EEF2FF',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#C7D2FE',
  },
  unenrolledEnrollPillText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#4338CA',
  },
  pushAlertBanner: {
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#F59E0B',
    borderRadius: 14,
    padding: 12,
    marginBottom: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  pushAlertTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#92400E',
    marginBottom: 2,
  },
  pushAlertDesc: {
    fontSize: 11.5,
    color: '#78350F',
    lineHeight: 16,
  },
  pushAlertActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  pushAlertBtnPrimary: {
    backgroundColor: '#D97706',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
  },
  pushAlertBtnPrimaryText: {
    color: '#FFFFFF',
    fontSize: 11.5,
    fontWeight: '800',
  },
  pushAlertBtnSecondary: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D97706',
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 8,
  },
  pushAlertBtnSecondaryText: {
    color: '#92400E',
    fontSize: 11.5,
    fontWeight: '700',
  },
});
