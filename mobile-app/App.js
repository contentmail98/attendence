import React, { useState, useEffect, useCallback } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TextInput,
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
} from './components/CustomIcons';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
    priority: Notifications.AndroidNotificationPriority.MAX,
  }),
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
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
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
                <Text style={{ fontSize: 14, marginRight: 6 }}>🔍</Text>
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
                    <Text style={{ color: '#94A3B8', fontSize: 14, paddingHorizontal: 4 }}>✕</Text>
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
      </Modal>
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
  counts = {},
  studentsList = [],
  selectedStudentId,
  onSelectStudent,
}) {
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
        <View style={styles.drawerContainer}>
          {/* Drawer Header */}
          <View style={styles.drawerHeader}>
            <View style={styles.drawerHeaderTop}>
              <View style={styles.drawerRoleBadge}>
                <Text style={styles.drawerRoleBadgeText}>
                  {isParent ? '🎓 PARENT PORTAL' : '👨‍🏫 FACULTY PORTAL'}
                </Text>
              </View>
              <TouchableOpacity style={styles.drawerCloseBtn} onPress={onClose} activeOpacity={0.7}>
                <CloseIcon size={18} color="#FFFFFF" />
              </TouchableOpacity>
            </View>

            <View style={styles.drawerProfileRow}>
              <View style={styles.drawerAvatar}>
                <Text style={styles.drawerAvatarText}>
                  {userProfile.name ? userProfile.name.charAt(0).toUpperCase() : (isParent ? 'S' : 'T')}
                </Text>
              </View>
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
                  <Text style={styles.drawerProfilePhone}>📱 {userProfile.phone}</Text>
                ) : null}
              </View>
            </View>
          </View>

          {/* Drawer Navigation Items */}
          <ScrollView style={styles.drawerBody} showsVerticalScrollIndicator={false}>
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
                      {isCur && <Text style={{ color: '#4F46E5', fontWeight: '800' }}>✓</Text>}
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
                    <Text style={{ fontSize: 16 }}>🏠</Text>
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
                    <Text style={{ fontSize: 16 }}>📅</Text>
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
                    <Text style={{ fontSize: 16 }}>📢</Text>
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
                    <Text style={{ fontSize: 16 }}>🗓️</Text>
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
                    <Text style={{ fontSize: 16 }}>📈</Text>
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
                    <Text style={{ fontSize: 16 }}>🏠</Text>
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
                  style={[styles.drawerNavItem, activeTab === 'early_out' && styles.drawerNavItemActive]}
                  onPress={() => { onNavigate('early_out'); onClose(); }}
                >
                  <View style={[styles.drawerNavIconBox, { backgroundColor: '#FEE2E2' }]}>
                    <Text style={{ fontSize: 16 }}>🚨</Text>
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
                    <Text style={{ fontSize: 16 }}>📢</Text>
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
                    <Text style={{ fontSize: 16 }}>🗓️</Text>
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
                    <Text style={{ fontSize: 16 }}>📝</Text>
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
              </>
            )}

            <View style={styles.drawerDivider} />

            <Text style={styles.drawerSectionLabel}>SYSTEM ACTIONS</Text>

            <TouchableOpacity
              style={styles.drawerActionItem}
              onPress={() => { onTestSound && onTestSound(); }}
            >
              <Text style={{ fontSize: 16, marginRight: 12 }}>🔔</Text>
              <Text style={styles.drawerActionText}>Test Notification Sound</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.drawerActionItem}
              onPress={() => { onRefresh && onRefresh(); onClose(); }}
            >
              <Text style={{ fontSize: 16, marginRight: 12 }}>🔄</Text>
              <Text style={styles.drawerActionText}>Sync & Refresh Data</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.drawerActionItem, { marginTop: 6 }]}
              onPress={() => { onClose(); onLogout && onLogout(); }}
            >
              <Text style={{ fontSize: 16, marginRight: 12 }}>🚪</Text>
              <Text style={[styles.drawerActionText, { color: '#EF4444', fontWeight: '700' }]}>Logout</Text>
            </TouchableOpacity>
          </ScrollView>

          {/* Drawer Footer */}
          <View style={styles.drawerFooter}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <View style={styles.drawerStatusDot} />
              <Text style={styles.drawerFooterText}>Biometric Gateway Online</Text>
            </View>
            <Text style={styles.drawerVersionText}>v1.0.0 • OTA Enabled</Text>
          </View>
        </View>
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
  const [students, setStudents] = useState([]);
  const [selectedStudent, setSelectedStudent] = useState(null);
  const [instituteMeta, setInstituteMeta] = useState(null);
  const [deviceToken, setDeviceToken] = useState(null);

  // Active navigation tab (Default to icon-based 'home')
  // Parent Tabs: 'home' | 'attendance' | 'announcements' | 'timetable' | 'tests'
  // Teacher Tabs: 'home' | 'early_out' | 'notices' | 'timetable_mgmt' | 'tests_mgmt'
  const [parentTab, setParentTab] = useState('home');
  const [teacherTab, setTeacherTab] = useState('home');

  // Parent Data
  const [attendanceLogs, setAttendanceLogs] = useState([]);
  const [announcements, setAnnouncements] = useState([]);
  const [timetableSlots, setTimetableSlots] = useState([]);
  const [selectedTimetableDay, setSelectedTimetableDay] = useState(
    DAYS_OF_WEEK[new Date().getDay() === 0 ? 6 : new Date().getDay() - 1]
  );
  const [cumulativeTests, setCumulativeTests] = useState(null);
  const [refreshing, setRefreshing] = useState(false);

  // Teacher Management State
  const [allStudents, setAllStudents] = useState([]);
  const [earlyOutStudentId, setEarlyOutStudentId] = useState('');
  const [earlyOutReason, setEarlyOutReason] = useState('Medical / Sick');
  const [earlyOutNotes, setEarlyOutNotes] = useState('');
  const [earlyOutSubmitting, setEarlyOutSubmitting] = useState(false);

  // Teacher Announcement Form
  const [annTitle, setAnnTitle] = useState('');
  const [annCategory, setAnnCategory] = useState('HOLIDAY');
  const [annDate, setAnnDate] = useState('');
  const [annDesc, setAnnDesc] = useState('');
  const [annSubmitting, setAnnSubmitting] = useState(false);

  // Teacher Timetable Form
  const [ttDay, setTtDay] = useState('Monday');
  const [ttSubject, setTtSubject] = useState('');
  const [ttTimeSlot, setTtTimeSlot] = useState('');
  const [ttTeacher, setTtTeacher] = useState('');
  const [ttRoom, setTtRoom] = useState('');
  const [ttSubmitting, setTtSubmitting] = useState(false);

  // Teacher Tests & Grading Form
  const [teacherTests, setTeacherTests] = useState([]);
  const [selectedTestForGrading, setSelectedTestForGrading] = useState(null);
  const [testGradesMap, setTestGradesMap] = useState({});
  const [testRemarksMap, setTestRemarksMap] = useState({});
  const [newTestName, setNewTestName] = useState('');
  const [newTestSubject, setNewTestSubject] = useState('');
  const [newTestMaxMarks, setNewTestMaxMarks] = useState('100');
  const [testSubmitting, setTestSubmitting] = useState(false);

  // Sync push token to server
  const syncPushTokenToServer = useCallback(async (tokenToSync, instCode, userPhone) => {
    if (!tokenToSync || !instCode || !userPhone) return;
    try {
      await fetch(`${SERVER_URL}/api/parents/register-token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          institute_code: instCode.trim().toLowerCase(),
          parent_phone: userPhone.trim(),
          expo_push_token: tokenToSync,
        }),
      });
      console.log('Push token synced to server for:', userPhone);
    } catch (e) {
      console.log('Push token sync error:', e);
    }
  }, []);

  // Restore session on app launch
  useEffect(() => {
    const restoreSession = async () => {
      try {
        const savedSession = await AsyncStorage.getItem('@auth_session');
        if (savedSession) {
          const parsed = JSON.parse(savedSession);
          const { instituteCode: savedCode, phone: savedPhone, selectedStudentId } = parsed;
          if (savedCode && savedPhone) {
            setInstituteCode(savedCode);
            setPhone(savedPhone);

            const res = await fetchWithTimeout(
              `${SERVER_URL}/api/institutes/${savedCode.trim().toLowerCase()}/auth/login`,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ phone: savedPhone.trim() }),
              },
              8000
            );

            if (res.ok) {
              const data = await res.json();
              const isTeacher = data.roles?.includes('teacher');
              const roleToSet = isTeacher ? 'teacher' : 'parent';

              setRoles(data.roles || ['parent']);
              setActiveRole(roleToSet);
              setInstituteMeta(data.institute);
              setTeacherData(data.teacher || null);
              setStudents(data.students || []);

              if (roleToSet === 'teacher') {
                loadTeacherData(savedCode);
              } else if (Array.isArray(data.students) && data.students.length > 0) {
                const matched = selectedStudentId
                  ? data.students.find((s) => s.student_id === selectedStudentId)
                  : data.students[0];
                const active = matched || data.students[0];
                setSelectedStudent(active);
                loadStudentData(active.student_id, savedCode);
              }

              setIsLoggedIn(true);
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

  // Register push notifications
  useEffect(() => {
    registerForPushNotificationsAsync().then((token) => {
      if (token) setDeviceToken(token);
    });
  }, []);

  // Keep server updated with push token
  useEffect(() => {
    if (isLoggedIn && deviceToken && instituteCode && phone) {
      syncPushTokenToServer(deviceToken, instituteCode, phone);
    }
  }, [isLoggedIn, deviceToken, instituteCode, phone, syncPushTokenToServer]);

  // Live polling for biometric attendance updates
  useEffect(() => {
    if (!isLoggedIn || !selectedStudent || activeRole !== 'parent') return;

    let lastKnownPunchId = null;

    const pollInterval = setInterval(async () => {
      try {
        const res = await fetchWithTimeout(
          `${SERVER_URL}/api/institutes/${instituteCode.trim().toLowerCase()}/students/${selectedStudent.student_id}/attendance`,
          {},
          5000
        );
        if (!res.ok) return;
        const logs = await res.json();
        if (Array.isArray(logs) && logs.length > 0) {
          const latest = logs[0];
          if (lastKnownPunchId === null) {
            lastKnownPunchId = latest.id;
          } else if (latest.id !== lastKnownPunchId) {
            lastKnownPunchId = latest.id;
            setAttendanceLogs(logs);

            try {
              const isEntry = latest.punch_type === 'ENTRY';
              Vibration.vibrate([0, 500, 200, 500]);
              await Notifications.scheduleNotificationAsync({
                content: {
                  title: latest.is_early_exit
                    ? '🚨 Early Departure Recorded'
                    : isEntry
                    ? 'Student Check-In Verified'
                    : 'Student Check-Out Verified',
                  body: latest.is_early_exit
                    ? `${selectedStudent.name} left early. Reason: ${latest.reason || 'Not specified'}.`
                    : isEntry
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
    }, 4000);

    return () => clearInterval(pollInterval);
  }, [isLoggedIn, selectedStudent, instituteCode, activeRole]);

  async function registerForPushNotificationsAsync() {
    let token = null;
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
      } catch (channelErr) {
        console.log('Channel setup error:', channelErr);
      }
    }

    if (Device.isDevice) {
      try {
        const { status: existingStatus } = await Notifications.getPermissionsAsync();
        let finalStatus = existingStatus;
        if (existingStatus !== 'granted') {
          const { status } = await Notifications.requestPermissionsAsync();
          finalStatus = status;
        }

        if (finalStatus !== 'granted') return null;

        const projectId =
          Constants?.expoConfig?.extra?.eas?.projectId ??
          Constants?.easConfig?.projectId;

        try {
          const expoTokenData = await Notifications.getExpoPushTokenAsync({ projectId });
          token = expoTokenData?.data;
        } catch (pushErr) {
          const fallbackToken = await Notifications.getExpoPushTokenAsync();
          token = fallbackToken?.data;
        }
      } catch (deviceErr) {
        console.error('Push registration error:', deviceErr);
      }
    }
    return token;
  }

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
    try {
      const res = await fetchWithTimeout(
        `${SERVER_URL}/api/institutes/${cleanCode}/auth/login`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone: cleanPhone }),
        },
        10000
      );

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.detail || `Login failed (status ${res.status})`);
      }

      const data = await res.json();
      const userRoles = data.roles || ['parent'];
      const isTeacher = userRoles.includes('teacher');
      const chosenRole = isTeacher ? 'teacher' : 'parent';

      setRoles(userRoles);
      setActiveRole(chosenRole);
      setInstituteMeta(data.institute);
      setTeacherData(data.teacher || null);
      setStudents(data.students || []);

      // Reset tabs to icon-based home
      setParentTab('home');
      setTeacherTab('home');

      let firstStudent = null;
      if (chosenRole === 'teacher') {
        loadTeacherData(cleanCode);
      } else if (Array.isArray(data.students) && data.students.length > 0) {
        firstStudent = data.students[0];
        setSelectedStudent(firstStudent);
        loadStudentData(firstStudent.student_id, cleanCode);
      }

      setIsLoggedIn(true);

      // Save persistent session
      await AsyncStorage.setItem(
        '@auth_session',
        JSON.stringify({
          instituteCode: cleanCode,
          phone: cleanPhone,
          activeRole: chosenRole,
          selectedStudentId: firstStudent ? firstStudent.student_id : null,
        })
      );

      if (deviceToken) {
        syncPushTokenToServer(deviceToken, cleanCode, cleanPhone);
      }
    } catch (err) {
      Alert.alert('Login Failed', err.message || 'Unable to connect to server.');
    } finally {
      setLoading(false);
    }
  };

  const handleLogout = async () => {
    try {
      await AsyncStorage.removeItem('@auth_session');
    } catch (e) {}
    setIsLoggedIn(false);
    setRoles([]);
    setActiveRole('parent');
    setTeacherData(null);
    setStudents([]);
    setSelectedStudent(null);
    setAttendanceLogs([]);
    setAnnouncements([]);
    setTimetableSlots([]);
    setCumulativeTests(null);
    setParentTab('home');
    setTeacherTab('home');
  };

  // Load all student/parent dashboard data
  const loadStudentData = async (studentId, code) => {
    const c = (code || instituteCode || '').trim().toLowerCase();
    if (!c || !studentId) return;

    fetchAttendance(studentId, c);
    fetchAnnouncements(c);
    fetchTimetable(c);
    fetchCumulativeTests(studentId, c);
  };

  // Load all teacher dashboard data
  const loadTeacherData = async (code) => {
    const c = (code || instituteCode || '').trim().toLowerCase();
    if (!c) return;

    fetchInstituteStudents(c);
    fetchAnnouncements(c);
    fetchTimetable(c);
    fetchTeacherTests(c);
  };

  const fetchAttendance = async (studentId, code) => {
    const c = (code || instituteCode || '').trim().toLowerCase();
    try {
      const res = await fetchWithTimeout(
        `${SERVER_URL}/api/institutes/${c}/students/${studentId}/attendance`,
        {},
        8000
      );
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) setAttendanceLogs(data);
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
      const res = await fetchWithTimeout(`${SERVER_URL}/api/institutes/${c}/timetable`, {}, 8000);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) setTimetableSlots(data);
      }
    } catch (e) {
      console.log('Error fetching timetable:', e);
    }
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

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    if (activeRole === 'parent' && selectedStudent) {
      await Promise.all([
        fetchAttendance(selectedStudent.student_id, instituteCode),
        fetchAnnouncements(instituteCode),
        fetchTimetable(instituteCode),
        fetchCumulativeTests(selectedStudent.student_id, instituteCode),
      ]);
    } else if (activeRole === 'teacher') {
      await Promise.all([
        fetchInstituteStudents(instituteCode),
        fetchAnnouncements(instituteCode),
        fetchTimetable(instituteCode),
        fetchTeacherTests(instituteCode),
      ]);
    }
    setRefreshing(false);
  }, [activeRole, selectedStudent, instituteCode]);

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
        },
        trigger: null,
      });
      Alert.alert('Alert Triggered', 'High-priority chime and vibration tested successfully!');
    } catch (err) {
      console.log('Sound test error:', err);
    }
  };

  // --- TEACHER ACTIONS ---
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
    if (!annTitle.trim() || !annDesc.trim()) {
      Alert.alert('Required', 'Please enter Title and Description.');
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
            batch_grade: 'All',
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
    if (!ttSubject.trim() || !ttTimeSlot.trim()) {
      Alert.alert('Required', 'Please enter Subject and Time Slot (e.g. 04:00 PM - 05:30 PM).');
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
            grade: 'All',
          }),
        },
        10000
      );

      if (!res.ok) throw new Error('Failed to add timetable slot.');
      Alert.alert('Slot Added', `Class schedule added for ${ttDay}!`);
      setTtSubject('');
      setTtTimeSlot('');
      setTtRoom('');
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

  const handleCreateTest = async () => {
    if (!newTestName.trim() || !newTestSubject.trim()) {
      Alert.alert('Required', 'Please enter Test Name and Subject.');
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
            grade: 'All',
          }),
        },
        10000
      );

      if (!res.ok) throw new Error('Failed to create test.');
      Alert.alert('Test Created', 'New test created! You can now grade students.');
      setNewTestName('');
      setNewTestSubject('');
      fetchTeacherTests(c);
    } catch (e) {
      Alert.alert('Error', e.message || 'Failed to create test.');
    } finally {
      setTestSubmitting(false);
    }
  };

  const handleSelectTestForGrading = async (test) => {
    setSelectedTestForGrading(test);
    try {
      const c = instituteCode.trim().toLowerCase();
      const res = await fetchWithTimeout(`${SERVER_URL}/api/institutes/${c}/tests/${test.id}/scores`, {}, 8000);
      if (res.ok) {
        const data = await res.json();
        const grades = {};
        const remarks = {};
        if (Array.isArray(data.scores)) {
          data.scores.forEach((s) => {
            grades[s.student_id] = s.marks_obtained.toString();
            if (s.remarks) remarks[s.student_id] = s.remarks;
          });
        }
        setTestGradesMap(grades);
        setTestRemarksMap(remarks);
      }
    } catch (e) {
      console.log('Error fetching test scores for grading:', e);
    }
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
        <View style={[styles.logCard, item.is_early_exit && styles.earlyExitCard]}>
          <PunchDirectionIcon isEntry={isEntry} size={22} />
          <View style={styles.logInfo}>
            <View style={styles.logRow}>
              <Text style={styles.logTime}>{timeStr}</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                {item.is_early_exit && (
                  <View style={styles.badgeEarlyExit}>
                    <Text style={styles.badgeTextEarlyExit}>🚨 EARLY EXIT</Text>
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
              <Text style={styles.deviceLabel}>{item.device_name || 'Biometric Gate'}</Text>
            </View>
          </View>
        </View>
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
        <ScrollView contentContainerStyle={{ flexGrow: 1 }} keyboardShouldPersistTaps="handled">
          <View style={styles.loginWrapper}>
            <View style={styles.heroSection}>
              <View style={styles.logoCircle}>
                <AcademyEmblem size={44} color="#FFFFFF" />
              </View>
              <Text style={styles.heroTitle}>Student Attendance Tracker</Text>
              <TouchableOpacity onPress={() => Linking.openURL('https://www.tiastech.in')} activeOpacity={0.8}>
                <Text style={styles.heroSubtitle}>
                  Designed and Developed by <Text style={{ fontWeight: '800', textDecorationLine: 'underline', color: '#FFFFFF' }}>TIAS</Text>
                </Text>
              </TouchableOpacity>
            </View>

            <View style={styles.loginCard}>
              <Text style={styles.cardHeader}>Institute Portal Login</Text>
              <Text style={styles.cardSubHeader}>Sign in as Teacher or Parent</Text>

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
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.signInButtonText}>Enter Institute Portal</Text>
                )}
              </TouchableOpacity>

              {/* Clean Single Privacy Policy Link */}
              <TouchableOpacity
                style={styles.privacyLinkContainer}
                onPress={() => Linking.openURL(`${SERVER_URL}/privacy-policy`)}
                activeOpacity={0.7}
              >
                <Text style={styles.privacyLinkText}>Privacy Policy</Text>
              </TouchableOpacity>
            </View>
          </View>
        </ScrollView>
      ) : (
        /* ================= 2. AUTHENTICATED PORTALS ================= */
        <View style={styles.dashboardWrapper}>
          {/* ============================================================ */}
          {/* ==================== A. PARENT PORTAL ==================== */}
          {/* ============================================================ */}
          {activeRole === 'parent' && (
            <View style={{ flex: 1 }}>
              {/* TOP HEADER WITH LEFT SIDEBAR MENU */}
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

                  <View style={styles.avatarCircle}>
                    <Text style={styles.avatarInitial}>
                      {selectedStudent?.name ? selectedStudent.name.charAt(0).toUpperCase() : 'S'}
                    </Text>
                  </View>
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
                      icon: '🎓',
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

              {/* FEATURE SCREEN SUB-HEADER (When inside a specific feature view) */}
              {parentTab !== 'home' && (
                <View style={styles.featureTopNav}>
                  <TouchableOpacity
                    style={styles.backBtn}
                    onPress={() => setParentTab('home')}
                    activeOpacity={0.75}
                  >
                    <BackArrowIcon size={16} color="#4338CA" />
                    <Text style={styles.backBtnText}>Dashboard</Text>
                  </TouchableOpacity>
                  <Text style={styles.featureTopNavTitle}>
                    {parentTab === 'attendance' && 'Attendance Logs'}
                    {parentTab === 'announcements' && 'Notices & Holidays'}
                    {parentTab === 'timetable' && 'Class Timetable'}
                    {parentTab === 'tests' && 'Tests & Cumulative'}
                  </Text>
                  <TouchableOpacity
                    style={styles.navMenuBtnSmall}
                    onPress={() => setIsSidebarOpen(true)}
                    activeOpacity={0.75}
                    accessibilityLabel="Open Navigation Menu"
                  >
                    <MenuIcon size={16} color="#4338CA" />
                  </TouchableOpacity>
                </View>
              )}

              {/* ================= PARENT TAB: HOME (ICON-BASED DASHBOARD) ================= */}
              {parentTab === 'home' && (
                <ScrollView
                  contentContainerStyle={styles.homeScrollContent}
                  refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#4F46E5']} />}
                >
                  {/* Today's Status Banner Card */}
                  <View style={styles.todayCard}>
                    <View style={styles.todayCardContent}>
                      <Text style={styles.todayCardLabel}>TODAY'S BIOMETRIC STATUS</Text>
                      <View style={styles.todayStatusRow}>
                        <View
                          style={[
                            styles.statusDot,
                            todayLatest
                              ? todayLatest.is_early_exit
                                ? styles.dotAmber
                                : todayLatest.punch_type === 'ENTRY'
                                ? styles.dotGreen
                                : styles.dotRed
                              : styles.dotGray,
                          ]}
                        />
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
                          ? `Last punch at ${new Date(todayLatest.punch_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} • ${todayLatest.device_name || 'Biometric Scanner'}`
                          : 'Awaiting biometric gate check-in'}
                      </Text>
                    </View>
                    <View style={styles.todayBadge}>
                      <StatusCrest status={todayLatest ? todayLatest.punch_type : 'NONE'} size={40} />
                    </View>
                  </View>

                  {/* Section Title */}
                  <View style={styles.sectionHeaderRow}>
                    <Text style={styles.homeSectionTitle}>Institute Services</Text>
                    <Text style={styles.homeSectionSubtitle}>Tap an icon to explore</Text>
                  </View>

                  {/* 2x2 ICON GRID */}
                  <View style={styles.iconGridContainer}>
                    {/* Tile 1: Attendance History */}
                    <TouchableOpacity
                      style={styles.gridTile}
                      onPress={() => setParentTab('attendance')}
                      activeOpacity={0.8}
                    >
                      <View style={[styles.tileIconContainer, { backgroundColor: '#EEF2FF' }]}>
                        <Text style={styles.tileEmoji}>📅</Text>
                      </View>
                      <View style={styles.tilePillRow}>
                        <Text style={styles.tileBadgeGreen}>LIVE SYNC</Text>
                      </View>
                      <Text style={styles.tileTitle}>Attendance</Text>
                      <Text style={styles.tileSubtitle}>Punch history & early exits</Text>
                      <Text style={[styles.tileActionLink, { color: '#4F46E5' }]}>View Logs ›</Text>
                    </TouchableOpacity>

                    {/* Tile 2: Notices & Holidays */}
                    <TouchableOpacity
                      style={styles.gridTile}
                      onPress={() => setParentTab('announcements')}
                      activeOpacity={0.8}
                    >
                      <View style={[styles.tileIconContainer, { backgroundColor: '#FEF3C7' }]}>
                        <Text style={styles.tileEmoji}>📢</Text>
                      </View>
                      <View style={styles.tilePillRow}>
                        <Text style={styles.tileBadgeAmber}>{announcements.length} Active</Text>
                      </View>
                      <Text style={styles.tileTitle}>Notice Board</Text>
                      <Text style={styles.tileSubtitle}>Holidays & rescheduled classes</Text>
                      <Text style={[styles.tileActionLink, { color: '#D97706' }]}>Open Board ›</Text>
                    </TouchableOpacity>

                    {/* Tile 3: Weekly Timetable */}
                    <TouchableOpacity
                      style={styles.gridTile}
                      onPress={() => setParentTab('timetable')}
                      activeOpacity={0.8}
                    >
                      <View style={[styles.tileIconContainer, { backgroundColor: '#E0F2FE' }]}>
                        <Text style={styles.tileEmoji}>🗓️</Text>
                      </View>
                      <View style={styles.tilePillRow}>
                        <Text style={styles.tileBadgeBlue}>Mon – Sun</Text>
                      </View>
                      <Text style={styles.tileTitle}>Timetable</Text>
                      <Text style={styles.tileSubtitle}>Weekly class routine & faculty</Text>
                      <Text style={[styles.tileActionLink, { color: '#0284C7' }]}>Check Routine ›</Text>
                    </TouchableOpacity>

                    {/* Tile 4: Test Results & Cumulative Tracking */}
                    <TouchableOpacity
                      style={styles.gridTile}
                      onPress={() => setParentTab('tests')}
                      activeOpacity={0.8}
                    >
                      <View style={[styles.tileIconContainer, { backgroundColor: '#DCFCE7' }]}>
                        <Text style={styles.tileEmoji}>📈</Text>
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
                    </TouchableOpacity>
                  </View>
                </ScrollView>
              )}

              {/* ================= PARENT TAB: ATTENDANCE LOGS ================= */}
              {parentTab === 'attendance' && (
                <View style={{ flex: 1 }}>
                  <View style={styles.liveStatusBar}>
                    <View style={styles.liveIndicatorRow}>
                      <View style={styles.livePulseDot} />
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
                    contentContainerStyle={styles.listContent}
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
                  data={announcements}
                  keyExtractor={(item) => item.id.toString()}
                  refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#4F46E5']} />}
                  contentContainerStyle={styles.listContent}
                  ListHeaderComponent={
                    <View style={styles.subHeaderBox}>
                      <Text style={styles.subHeaderTitle}>📢 Institute Notice Board</Text>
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
                              {isHoliday ? '🎉 HOLIDAY' : isReschedule ? '⏰ CLASS RESCHEDULE' : isExam ? '📝 EXAM NOTICE' : '📢 NOTICE'}
                            </Text>
                          </View>
                          {item.effective_date && (
                            <View style={styles.datePill}>
                              <Text style={styles.datePillText}>📅 {item.effective_date}</Text>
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
                      <Text style={styles.emptyIcon}>📢</Text>
                      <Text style={styles.emptyTitle}>No Announcements</Text>
                      <Text style={styles.emptyDesc}>No active notices or holiday announcements at this time.</Text>
                    </View>
                  }
                />
              )}

              {/* ================= PARENT TAB: WEEKLY TIMETABLE ================= */}
              {parentTab === 'timetable' && (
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
                          icon: '🗓️',
                        };
                      })}
                      onSelect={setSelectedTimetableDay}
                    />
                  </View>

                  <FlatList
                    data={timetableSlots.filter((s) => s.day.toLowerCase() === selectedTimetableDay.toLowerCase())}
                    keyExtractor={(item) => item.id.toString()}
                    refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#4F46E5']} />}
                    contentContainerStyle={styles.listContent}
                    ListHeaderComponent={
                      <View style={styles.subHeaderBox}>
                        <Text style={styles.subHeaderTitle}>🗓 {selectedTimetableDay} Class Schedule</Text>
                        <Text style={styles.subHeaderDesc}>Routine for {selectedStudent?.institute_name || 'Institute'}</Text>
                      </View>
                    }
                    renderItem={({ item }) => (
                      <View style={styles.timetableCard}>
                        <View style={styles.timeBadge}>
                          <Text style={styles.timeBadgeText}>{item.time_slot}</Text>
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.ttSubjectText}>{item.subject}</Text>
                          <View style={styles.ttMetaRow}>
                            {item.teacher && <Text style={styles.ttMetaText}>👨‍🏫 {item.teacher}</Text>}
                            {item.room && <Text style={styles.ttMetaText}>🚪 {item.room}</Text>}
                            {item.grade && <Text style={styles.ttMetaText}>👥 {item.grade}</Text>}
                          </View>
                        </View>
                      </View>
                    )}
                    ListEmptyComponent={
                      <View style={styles.emptyState}>
                        <Text style={styles.emptyIcon}>🏖</Text>
                        <Text style={styles.emptyTitle}>No Classes on {selectedTimetableDay}</Text>
                        <Text style={styles.emptyDesc}>Enjoy your study break or revision time.</Text>
                      </View>
                    }
                  />
                </View>
              )}

              {/* ================= PARENT TAB: TESTS & CUMULATIVE TRACKING ================= */}
              {parentTab === 'tests' && (
                <ScrollView
                  contentContainerStyle={styles.listContent}
                  refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#4F46E5']} />}
                >
                  {cumulativeTests ? (
                    <View>
                      {/* CUMULATIVE SUMMARY CARD */}
                      <View style={styles.cumulativeHeaderCard}>
                        <Text style={styles.cumulativeCardTitle}>📈 Cumulative Performance Tracking</Text>
                        <Text style={styles.cumulativeCardSub}>
                          Tracking test-by-test academic progression for {cumulativeTests.student_name}
                        </Text>

                        {/* Stat Badges */}
                        <View style={styles.statGrid}>
                          <View style={styles.statBox}>
                            <Text style={styles.statValue}>
                              {cumulativeTests.overall_improvement > 0 ? `+${cumulativeTests.overall_improvement}%` : `${cumulativeTests.overall_improvement}%`}
                            </Text>
                            <Text style={styles.statLabel}>Growth (T1 ➔ Latest)</Text>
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
                            <Text style={styles.statValue}>{cumulativeTests.total_tests}</Text>
                            <Text style={styles.statLabel}>Tests Taken</Text>
                          </View>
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
                        </View>
                      ))}
                    </View>
                  ) : (
                    <View style={styles.emptyState}>
                      <Text style={styles.emptyIcon}>📝</Text>
                      <Text style={styles.emptyTitle}>No Test Records</Text>
                      <Text style={styles.emptyDesc}>Published test results and cumulative growth tracking will appear here.</Text>
                    </View>
                  )}
                </ScrollView>
              )}

              {/* PARENT BOTTOM NAVIGATION BAR */}
              <View style={styles.bottomNav}>
                <TouchableOpacity
                  style={styles.navItem}
                  onPress={() => setParentTab('home')}
                  activeOpacity={0.7}
                >
                  <HomeTabIcon size={20} color={parentTab === 'home' ? '#4F46E5' : '#94A3B8'} />
                  <Text style={[styles.navText, parentTab === 'home' && styles.navTextActive]}>Home</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.navItem}
                  onPress={() => setParentTab('attendance')}
                  activeOpacity={0.7}
                >
                  <Text style={[styles.navEmoji, parentTab === 'attendance' && styles.navEmojiActive]}>📅</Text>
                  <Text style={[styles.navText, parentTab === 'attendance' && styles.navTextActive]}>Punches</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.navItem}
                  onPress={() => setParentTab('announcements')}
                  activeOpacity={0.7}
                >
                  <Text style={[styles.navEmoji, parentTab === 'announcements' && styles.navEmojiActive]}>📢</Text>
                  <Text style={[styles.navText, parentTab === 'announcements' && styles.navTextActive]}>Notices</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.navItem}
                  onPress={() => setParentTab('timetable')}
                  activeOpacity={0.7}
                >
                  <Text style={[styles.navEmoji, parentTab === 'timetable' && styles.navEmojiActive]}>🗓️</Text>
                  <Text style={[styles.navText, parentTab === 'timetable' && styles.navTextActive]}>Routine</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.navItem}
                  onPress={() => setParentTab('tests')}
                  activeOpacity={0.7}
                >
                  <Text style={[styles.navEmoji, parentTab === 'tests' && styles.navEmojiActive]}>📈</Text>
                  <Text style={[styles.navText, parentTab === 'tests' && styles.navTextActive]}>Tests</Text>
                </TouchableOpacity>
              </View>

              {/* Left Sidebar Drawer for Parent */}
              <SidebarDrawer
                isOpen={isSidebarOpen}
                onClose={() => setIsSidebarOpen(false)}
                role="parent"
                userProfile={{
                  name: selectedStudent?.name,
                  id: selectedStudent?.student_id,
                  instituteName: instituteMeta?.name || instituteCode.toUpperCase(),
                  phone: phone,
                }}
                activeTab={parentTab}
                onNavigate={(t) => setParentTab(t)}
                onLogout={handleLogout}
                onTestSound={handleTestSound}
                onRefresh={onRefresh}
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
              {/* TOP HEADER WITH LEFT SIDEBAR MENU (NO PARENT VIEW SWITCHER) */}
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

                  <View style={[styles.avatarCircle, { backgroundColor: '#EDE9FE' }]}>
                    <Text style={[styles.avatarInitial, { color: '#6D28D9' }]}>
                      {teacherData?.name ? teacherData.name.charAt(0).toUpperCase() : 'T'}
                    </Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.headerStudentName} numberOfLines={1}>
                      {teacherData?.name || 'Faculty Member'}
                    </Text>
                    <Text style={styles.headerGradeText}>
                      {instituteMeta?.name || instituteCode.toUpperCase()} • {teacherData?.subject || 'Teacher'}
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

              {/* TEACHER SUB-HEADER (When inside a specific tool) */}
              {teacherTab !== 'home' && (
                <View style={styles.featureTopNav}>
                  <TouchableOpacity
                    style={styles.backBtn}
                    onPress={() => setTeacherTab('home')}
                    activeOpacity={0.75}
                  >
                    <BackArrowIcon size={16} color="#4338CA" />
                    <Text style={styles.backBtnText}>Dashboard</Text>
                  </TouchableOpacity>
                  <Text style={styles.featureTopNavTitle}>
                    {teacherTab === 'early_out' && 'Early Departure'}
                    {teacherTab === 'notices' && 'Broadcast Notice'}
                    {teacherTab === 'timetable_mgmt' && 'Timetable Manager'}
                    {teacherTab === 'tests_mgmt' && 'Grade Tests'}
                  </Text>
                  <TouchableOpacity
                    style={styles.navMenuBtnSmall}
                    onPress={() => setIsSidebarOpen(true)}
                    activeOpacity={0.75}
                    accessibilityLabel="Open Navigation Menu"
                  >
                    <MenuIcon size={16} color="#4338CA" />
                  </TouchableOpacity>
                </View>
              )}

              {/* ================= TEACHER TAB: HOME (ICON-BASED DASHBOARD) ================= */}
              {teacherTab === 'home' && (
                <ScrollView
                  contentContainerStyle={styles.homeScrollContent}
                  refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#4F46E5']} />}
                >
                  {/* Faculty Overview Card */}
                  <View style={styles.teacherOverviewCard}>
                    <Text style={styles.teacherOverviewTitle}>👨‍🏫 Faculty Control Center</Text>
                    <Text style={styles.teacherOverviewSub}>
                      Manage student attendance, broadcast notices, configure routine, and grade tests.
                    </Text>

                    {/* Quick Stats Grid with Direct Navigation */}
                    <View style={styles.teacherStatsGrid}>
                      <TouchableOpacity
                        style={styles.teacherStatItem}
                        onPress={() => setTeacherTab('early_out')}
                        activeOpacity={0.7}
                        accessibilityLabel="Go to Early Exit and Students"
                      >
                        <View style={styles.statCountHeader}>
                          <Text style={styles.teacherStatVal}>{allStudents.length}</Text>
                          <Text style={styles.statLinkArrow}>›</Text>
                        </View>
                        <Text style={styles.teacherStatLbl}>Students</Text>
                        <Text style={styles.statHintText}>Log Exit</Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={styles.teacherStatItem}
                        onPress={() => setTeacherTab('notices')}
                        activeOpacity={0.7}
                        accessibilityLabel="Go to Broadcast Notices"
                      >
                        <View style={styles.statCountHeader}>
                          <Text style={styles.teacherStatVal}>{announcements.length}</Text>
                          <Text style={styles.statLinkArrow}>›</Text>
                        </View>
                        <Text style={styles.teacherStatLbl}>Notices</Text>
                        <Text style={styles.statHintText}>Broadcast</Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={styles.teacherStatItem}
                        onPress={() => setTeacherTab('timetable_mgmt')}
                        activeOpacity={0.7}
                        accessibilityLabel="Go to Timetable Routine"
                      >
                        <View style={styles.statCountHeader}>
                          <Text style={styles.teacherStatVal}>{timetableSlots.length}</Text>
                          <Text style={styles.statLinkArrow}>›</Text>
                        </View>
                        <Text style={styles.teacherStatLbl}>Classes</Text>
                        <Text style={styles.statHintText}>Schedule</Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={styles.teacherStatItem}
                        onPress={() => setTeacherTab('tests_mgmt')}
                        activeOpacity={0.7}
                        accessibilityLabel="Go to Tests and Grading"
                      >
                        <View style={styles.statCountHeader}>
                          <Text style={styles.teacherStatVal}>{teacherTests.length}</Text>
                          <Text style={styles.statLinkArrow}>›</Text>
                        </View>
                        <Text style={styles.teacherStatLbl}>Tests</Text>
                        <Text style={styles.statHintText}>Grade Now</Text>
                      </TouchableOpacity>
                    </View>
                  </View>

                  {/* Section Title */}
                  <View style={styles.sectionHeaderRow}>
                    <Text style={styles.homeSectionTitle}>Teacher Services</Text>
                    <Text style={styles.homeSectionSubtitle}>Select an action below</Text>
                  </View>

                  {/* 2x2 TEACHER ICON GRID */}
                  <View style={styles.iconGridContainer}>
                    {/* Tile 1: Early Exit */}
                    <TouchableOpacity
                      style={styles.gridTile}
                      onPress={() => setTeacherTab('early_out')}
                      activeOpacity={0.8}
                    >
                      <View style={[styles.tileIconContainer, { backgroundColor: '#FEE2E2' }]}>
                        <Text style={styles.tileEmoji}>🚨</Text>
                      </View>
                      <View style={styles.tilePillRow}>
                        <Text style={styles.tileBadgeRed}>Instant Alert</Text>
                      </View>
                      <Text style={styles.tileTitle}>Early Exit Log</Text>
                      <Text style={styles.tileSubtitle}>Mark student out & alert parent</Text>
                      <Text style={[styles.tileActionLink, { color: '#DC2626' }]}>Record Exit ›</Text>
                    </TouchableOpacity>

                    {/* Tile 2: Declare Notice */}
                    <TouchableOpacity
                      style={styles.gridTile}
                      onPress={() => setTeacherTab('notices')}
                      activeOpacity={0.8}
                    >
                      <View style={[styles.tileIconContainer, { backgroundColor: '#FEF3C7' }]}>
                        <Text style={styles.tileEmoji}>📢</Text>
                      </View>
                      <View style={styles.tilePillRow}>
                        <Text style={styles.tileBadgeAmber}>Broadcast</Text>
                      </View>
                      <Text style={styles.tileTitle}>Declare Notice</Text>
                      <Text style={styles.tileSubtitle}>Broadcast holiday & reschedule</Text>
                      <Text style={[styles.tileActionLink, { color: '#D97706' }]}>Post Notice ›</Text>
                    </TouchableOpacity>

                    {/* Tile 3: Timetable Manager */}
                    <TouchableOpacity
                      style={styles.gridTile}
                      onPress={() => setTeacherTab('timetable_mgmt')}
                      activeOpacity={0.8}
                    >
                      <View style={[styles.tileIconContainer, { backgroundColor: '#E0F2FE' }]}>
                        <Text style={styles.tileEmoji}>🗓️</Text>
                      </View>
                      <View style={styles.tilePillRow}>
                        <Text style={styles.tileBadgeBlue}>Schedule</Text>
                      </View>
                      <Text style={styles.tileTitle}>Timetable</Text>
                      <Text style={styles.tileSubtitle}>Set weekly routine Mon–Sun</Text>
                      <Text style={[styles.tileActionLink, { color: '#0284C7' }]}>Manage Routine ›</Text>
                    </TouchableOpacity>

                    {/* Tile 4: Tests & Grading */}
                    <TouchableOpacity
                      style={styles.gridTile}
                      onPress={() => setTeacherTab('tests_mgmt')}
                      activeOpacity={0.8}
                    >
                      <View style={[styles.tileIconContainer, { backgroundColor: '#EDE9FE' }]}>
                        <Text style={styles.tileEmoji}>📝</Text>
                      </View>
                      <View style={styles.tilePillRow}>
                        <Text style={styles.tileBadgePurple}>Marks Entry</Text>
                      </View>
                      <Text style={styles.tileTitle}>Grade Tests</Text>
                      <Text style={styles.tileSubtitle}>Input marks & notify parents</Text>
                      <Text style={[styles.tileActionLink, { color: '#7C3AED' }]}>Grade Now ›</Text>
                    </TouchableOpacity>
                  </View>
                </ScrollView>
              )}

              {/* ================= TEACHER TAB: EARLY EXIT LOGGING ================= */}
              {teacherTab === 'early_out' && (
                <ScrollView contentContainerStyle={styles.listContent} keyboardShouldPersistTaps="handled">
                  <View style={styles.formCard}>
                    <Text style={styles.formCardTitle}>🚨 Log Student Early Departure</Text>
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
                        icon: '🎓',
                      }))}
                      onSelect={setEarlyOutStudentId}
                    />

                    <DropdownPicker
                      label="SELECT DEPARTURE REASON"
                      value={earlyOutReason}
                      options={[
                        { value: 'Medical / Sick', label: '🤒 Medical / Sick', subLabel: 'High fever, unwell, medical emergency' },
                        { value: 'Family Emergency', label: '🚨 Family Emergency', subLabel: 'Urgent family situation' },
                        { value: 'Doctor Appointment', label: '🏥 Doctor Appointment', subLabel: 'Scheduled clinic visit' },
                        { value: 'Special Permission', label: '📋 Special Permission', subLabel: 'Prior teacher/dean approval' },
                        { value: 'Disciplinary / Sent Home', label: '⚠️ Disciplinary', subLabel: 'Sent home for violation' },
                        { value: 'Other / Custom', label: '✍️ Other Reason', subLabel: 'Custom note specified below' },
                      ]}
                      onSelect={setEarlyOutReason}
                    />

                    <Text style={[styles.formLabel, { marginTop: 12 }]}>OR CUSTOM REASON</Text>
                    <TextInput
                      style={styles.textInputFull}
                      placeholder="e.g. Unwell, Fever, Prior Permission"
                      value={earlyOutReason}
                      onChangeText={setEarlyOutReason}
                    />

                    <Text style={[styles.formLabel, { marginTop: 12 }]}>INTERNAL NOTES (OPTIONAL)</Text>
                    <TextInput
                      style={[styles.textInputFull, { height: 70, textAlignVertical: 'top' }]}
                      placeholder="e.g. Left with father after phone verification"
                      multiline
                      value={earlyOutNotes}
                      onChangeText={setEarlyOutNotes}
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
                <ScrollView contentContainerStyle={styles.listContent} keyboardShouldPersistTaps="handled">
                  <View style={styles.formCard}>
                    <Text style={styles.formCardTitle}>📢 Broadcast Notice or Holiday</Text>
                    <Text style={styles.formCardDesc}>
                      Posts to the parent notice board and sends a push notification to every registered parent.
                    </Text>

                    <DropdownPicker
                      label="SELECT ANNOUNCEMENT CATEGORY"
                      value={annCategory}
                      options={[
                        { value: 'HOLIDAY', label: '🎉 Holiday (Center Closed)', subLabel: 'Public holiday or break', icon: '🎉' },
                        { value: 'CLASS_CHANGE', label: '⏰ Class Reschedule / Time Change', subLabel: 'Room or timing update', icon: '⏰' },
                        { value: 'EXAM', label: '📝 Exam & Test Schedule', subLabel: 'Upcoming test alert', icon: '📝' },
                        { value: 'GENERAL', label: '📢 General Circular', subLabel: 'Administrative notice', icon: '📢' },
                      ]}
                      onSelect={setAnnCategory}
                    />

                    <Text style={[styles.formLabel, { marginTop: 12 }]}>NOTICE TITLE</Text>
                    <TextInput
                      style={styles.textInputFull}
                      placeholder="e.g. Holiday on Guru Nanak Jayanti"
                      value={annTitle}
                      onChangeText={setAnnTitle}
                    />

                    <Text style={[styles.formLabel, { marginTop: 12 }]}>EFFECTIVE DATE / TIME</Text>
                    <TextInput
                      style={styles.textInputFull}
                      placeholder="e.g. Friday 28 Nov or Tomorrow 5 PM"
                      value={annDate}
                      onChangeText={setAnnDate}
                    />

                    <Text style={[styles.formLabel, { marginTop: 12 }]}>DESCRIPTION / DETAILS</Text>
                    <TextInput
                      style={[styles.textInputFull, { height: 90, textAlignVertical: 'top' }]}
                      placeholder="Provide complete details for parents..."
                      multiline
                      value={annDesc}
                      onChangeText={setAnnDesc}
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
                      {item.effective_date && <Text style={styles.annMeta}>Effective: {item.effective_date}</Text>}
                    </View>
                  ))}
                </ScrollView>
              )}

              {/* ================= TEACHER TAB: TIMETABLE MANAGEMENT ================= */}
              {teacherTab === 'timetable_mgmt' && (
                <ScrollView contentContainerStyle={styles.listContent} keyboardShouldPersistTaps="handled">
                  <View style={styles.formCard}>
                    <Text style={styles.formCardTitle}>🗓 Add Weekly Timetable Slot</Text>

                    <DropdownPicker
                      label="SELECT DAY OF WEEK"
                      value={ttDay}
                      options={DAYS_OF_WEEK.map((d) => ({
                        value: d,
                        label: `${d}`,
                        icon: '🗓️',
                      }))}
                      onSelect={setTtDay}
                    />

                    <Text style={styles.formLabel}>SUBJECT</Text>
                    <TextInput
                      style={styles.textInputFull}
                      placeholder="e.g. Chemistry - Organic"
                      value={ttSubject}
                      onChangeText={setTtSubject}
                    />

                    <Text style={[styles.formLabel, { marginTop: 12 }]}>TIME SLOT</Text>
                    <TextInput
                      style={styles.textInputFull}
                      placeholder="e.g. 04:00 PM - 05:30 PM"
                      value={ttTimeSlot}
                      onChangeText={setTtTimeSlot}
                    />

                    <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.formLabel}>FACULTY NAME</Text>
                        <TextInput
                          style={styles.textInputFull}
                          placeholder="e.g. Arup Sir"
                          value={ttTeacher}
                          onChangeText={setTtTeacher}
                        />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.formLabel}>ROOM</Text>
                        <TextInput
                          style={styles.textInputFull}
                          placeholder="e.g. Room 1"
                          value={ttRoom}
                          onChangeText={setTtRoom}
                        />
                      </View>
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
                  {timetableSlots.map((slot) => (
                    <View key={slot.id} style={styles.timetableCard}>
                      <View style={styles.timeBadge}>
                        <Text style={styles.timeBadgeText}>{slot.day}</Text>
                        <Text style={[styles.timeBadgeText, { fontSize: 10, marginTop: 2 }]}>{slot.time_slot}</Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.ttSubjectText}>{slot.subject}</Text>
                        <Text style={styles.ttMetaText}>👨‍🏫 {slot.teacher || 'Faculty'} • 🚪 {slot.room || 'Room'}</Text>
                      </View>
                      <TouchableOpacity onPress={() => handleDeleteTimetableSlot(slot.id)}>
                        <Text style={{ color: '#EF4444', fontWeight: '700', fontSize: 12 }}>Delete</Text>
                      </TouchableOpacity>
                    </View>
                  ))}
                </ScrollView>
              )}

              {/* ================= TEACHER TAB: TESTS & GRADING ================= */}
              {teacherTab === 'tests_mgmt' && (
                <ScrollView contentContainerStyle={styles.listContent} keyboardShouldPersistTaps="handled">
                  {selectedTestForGrading ? (
                    <View style={styles.formCard}>
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                        <Text style={styles.formCardTitle}>Grading: {selectedTestForGrading.name}</Text>
                        <TouchableOpacity onPress={() => setSelectedTestForGrading(null)}>
                          <Text style={{ color: '#4F46E5', fontWeight: '700' }}>Done</Text>
                        </TouchableOpacity>
                      </View>
                      <Text style={styles.formCardDesc}>
                        Subject: {selectedTestForGrading.subject} • Max Marks: {selectedTestForGrading.max_marks}
                      </Text>

                      {allStudents.map((st) => (
                        <View key={st.student_id} style={styles.studentGradeRow}>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.stGradeName}>#{st.student_id} {st.name}</Text>
                            <TextInput
                              style={[styles.textInputFull, { marginTop: 4, height: 38, fontSize: 13 }]}
                              placeholder="Remarks (e.g. Good improvement!)"
                              value={testRemarksMap[st.student_id] || ''}
                              onChangeText={(t) => setTestRemarksMap({ ...testRemarksMap, [st.student_id]: t })}
                            />
                          </View>
                          <View style={{ width: 80, marginLeft: 10 }}>
                            <TextInput
                              style={[styles.textInputFull, { textAlign: 'center', fontWeight: '800', height: 42 }]}
                              placeholder="Marks"
                              keyboardType="numeric"
                              maxLength={3}
                              value={testGradesMap[st.student_id] || ''}
                              onChangeText={(val) => setTestGradesMap({ ...testGradesMap, [st.student_id]: val })}
                            />
                          </View>
                        </View>
                      ))}

                      <TouchableOpacity
                        style={styles.submitActionBtn}
                        onPress={handlePublishTestScores}
                        disabled={testSubmitting}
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
                        <Text style={styles.formCardTitle}>📝 Create New Test</Text>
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

                        <TouchableOpacity
                          style={styles.submitActionBtn}
                          onPress={handleCreateTest}
                          disabled={testSubmitting}
                        >
                          {testSubmitting ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.submitActionBtnText}>Create Test</Text>}
                        </TouchableOpacity>
                      </View>

                      <Text style={[styles.sectionHeading, { marginTop: 20, marginBottom: 8 }]}>Tests & Cumulative History</Text>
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
                              icon: '📝',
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
                            <View style={{ flex: 1 }}>
                              <Text style={styles.testNameText}>{t.name}</Text>
                              <Text style={styles.testSubjectText}>{t.subject} • Max: {t.max_marks}</Text>
                              <Text style={styles.ttMetaText}>
                                Graded: {t.graded_students_count} students {t.class_average_pct ? `• Average: ${t.class_average_pct}%` : ''}
                              </Text>
                            </View>
                            <TouchableOpacity
                              style={styles.gradeActionBtn}
                              onPress={() => handleSelectTestForGrading(t)}
                            >
                              <Text style={styles.gradeActionBtnText}>Grade Marks</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      ))}
                    </View>
                  )}
                </ScrollView>
              )}

              {/* TEACHER BOTTOM NAVIGATION BAR */}
              <View style={styles.bottomNav}>
                <TouchableOpacity
                  style={styles.navItem}
                  onPress={() => setTeacherTab('home')}
                  activeOpacity={0.7}
                >
                  <HomeTabIcon size={20} color={teacherTab === 'home' ? '#4F46E5' : '#94A3B8'} />
                  <Text style={[styles.navText, teacherTab === 'home' && styles.navTextActive]}>Home</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.navItem}
                  onPress={() => setTeacherTab('early_out')}
                  activeOpacity={0.7}
                >
                  <Text style={[styles.navEmoji, teacherTab === 'early_out' && styles.navEmojiActive]}>🚨</Text>
                  <Text style={[styles.navText, teacherTab === 'early_out' && styles.navTextActive]}>Early Exit</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.navItem}
                  onPress={() => setTeacherTab('notices')}
                  activeOpacity={0.7}
                >
                  <Text style={[styles.navEmoji, teacherTab === 'notices' && styles.navEmojiActive]}>📢</Text>
                  <Text style={[styles.navText, teacherTab === 'notices' && styles.navTextActive]}>Notices</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.navItem}
                  onPress={() => setTeacherTab('timetable_mgmt')}
                  activeOpacity={0.7}
                >
                  <Text style={[styles.navEmoji, teacherTab === 'timetable_mgmt' && styles.navEmojiActive]}>🗓️</Text>
                  <Text style={[styles.navText, teacherTab === 'timetable_mgmt' && styles.navTextActive]}>Routine</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.navItem}
                  onPress={() => setTeacherTab('tests_mgmt')}
                  activeOpacity={0.7}
                >
                  <Text style={[styles.navEmoji, teacherTab === 'tests_mgmt' && styles.navEmojiActive]}>📝</Text>
                  <Text style={[styles.navText, teacherTab === 'tests_mgmt' && styles.navTextActive]}>Grade</Text>
                </TouchableOpacity>
              </View>

              {/* Left Sidebar Drawer for Teacher */}
              <SidebarDrawer
                isOpen={isSidebarOpen}
                onClose={() => setIsSidebarOpen(false)}
                role="teacher"
                userProfile={{
                  name: teacherData?.name,
                  subject: teacherData?.subject,
                  instituteName: instituteMeta?.name || instituteCode.toUpperCase(),
                  phone: teacherData?.phone || phone,
                }}
                activeTab={teacherTab}
                onNavigate={(t) => setTeacherTab(t)}
                onLogout={handleLogout}
                onTestSound={handleTestSound}
                onRefresh={onRefresh}
                counts={{
                  students: allStudents.length,
                  announcements: announcements.length,
                  classes: timetableSlots.length,
                  tests: teacherTests.length,
                }}
              />
            </View>
          )}
        </View>
      )}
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
    marginRight: 10,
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
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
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
    paddingBottom: Platform.OS === 'ios' ? 20 : 8,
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
    color: '#4F46E5',
    fontWeight: '800',
  },

  /* LIST CONTENT */
  listContent: {
    paddingHorizontal: 16,
    paddingBottom: 24,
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
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 12,
  },
  timeBadge: {
    backgroundColor: '#EEF2FF',
    borderRadius: 10,
    paddingVertical: 6,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#C7D2FE',
  },
  timeBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#4338CA',
  },
  ttSubjectText: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
  },
  ttMetaRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 4,
  },
  ttMetaText: {
    fontSize: 12,
    color: '#64748B',
    fontWeight: '600',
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
  studentGradeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  stGradeName: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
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
    color: '#94A3B8',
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
  drawerFooter: {
    paddingVertical: 14,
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
});
