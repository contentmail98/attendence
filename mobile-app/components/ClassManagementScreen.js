import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import TextInput from './StyledTextInput';
import { UsersDirectoryIcon } from './CustomIcons';

export default function ClassManagementScreen({
  serverUrl,
  instituteCode,
  classesList = [],
  allStudents = [],
  onClassesChanged,
}) {
  const [className, setClassName] = useState('');
  const [classDesc, setClassDesc] = useState('');
  const [editingClass, setEditingClass] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  // Student grouping checklist modal
  const [groupingClass, setGroupingClass] = useState(null);
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [groupSearch, setGroupSearch] = useState('');
  const [debouncedGroupSearch, setDebouncedGroupSearch] = useState('');
  useEffect(() => {
    if (!groupSearch) { setDebouncedGroupSearch(''); return; }
    const timer = setTimeout(() => setDebouncedGroupSearch(groupSearch), 220);
    return () => clearTimeout(timer);
  }, [groupSearch]);
  const [savingGroup, setSavingGroup] = useState(false);

  const cleanCode = (instituteCode || '').trim().toLowerCase();

  const resetForm = () => {
    setEditingClass(null);
    setClassName('');
    setClassDesc('');
  };

  const handleSaveClass = async () => {
    const clean = className.trim();
    if (!clean) {
      Alert.alert('Required', 'Enter a Class / Batch name (e.g. Class 11, Class 12).');
      return;
    }
    setSubmitting(true);
    try {
      const url = editingClass
        ? `${serverUrl}/api/institutes/${cleanCode}/classes/${editingClass.id}`
        : `${serverUrl}/api/institutes/${cleanCode}/classes`;
      const res = await fetch(url, {
        method: editingClass ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: clean,
          description: classDesc.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'Failed to save class.');
      resetForm();
      onClassesChanged && (await onClassesChanged());
      Alert.alert('Saved', `Class "${clean}" saved cleanly.`);
    } catch (e) {
      Alert.alert('Error', e.message || 'Unable to save class.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteClass = (cls) => {
    const hasStudents = (cls.student_count || 0) > 0;
    Alert.alert(
      'Delete Class / Batch?',
      hasStudents
        ? `"${cls.name}" has ${cls.student_count} student(s). Deleting it will unassign them.`
        : `Delete "${cls.name}"?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              const res = await fetch(
                `${serverUrl}/api/institutes/${cleanCode}/classes/${cls.id}${hasStudents ? '?force=true' : ''}`,
                { method: 'DELETE' }
              );
              if (!res.ok) {
                const d = await res.json().catch(() => ({}));
                throw new Error(d.detail || 'Delete failed');
              }
              onClassesChanged && (await onClassesChanged());
            } catch (e) {
              Alert.alert('Error', e.message);
            }
          },
        },
      ]
    );
  };

  const openGroupingModal = (cls) => {
    setGroupingClass(cls);
    setSelectedIds(new Set(cls.student_ids || []));
    setGroupSearch('');
  };

  const toggleStudent = (sid) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(sid)) next.delete(sid);
      else next.add(sid);
      return next;
    });
  };

  const handleSaveGrouping = async () => {
    if (!groupingClass) return;
    setSavingGroup(true);
    try {
      const res = await fetch(
        `${serverUrl}/api/institutes/${cleanCode}/classes/${groupingClass.id}/assign-students`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            student_ids: Array.from(selectedIds),
            mode: 'set',
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'Failed to group students');
      setGroupingClass(null);
      onClassesChanged && (await onClassesChanged());
      Alert.alert('Students Grouped', `Updated student grouping for "${groupingClass.name}".`);
    } catch (e) {
      Alert.alert('Error', e.message);
    } finally {
      setSavingGroup(false);
    }
  };

  const filteredStudentsForGroup = allStudents.filter((st) => {
    const q = debouncedGroupSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      (st.name || '').toLowerCase().includes(q) ||
      (st.student_id || '').toLowerCase().includes(q) ||
      (st.grade || '').toLowerCase().includes(q)
    );
  });

  return (
    <ScrollView
      contentContainerStyle={styles.container}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            onClassesChanged && (await onClassesChanged());
            setRefreshing(false);
          }}
          colors={['#4F46E5']}
        />
      }
      keyboardShouldPersistTaps="handled"
    >
      {/* Create / Rename Class Form */}
      <View style={styles.formCard}>
        <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 6 }}>
          <UsersDirectoryIcon size={20} color="#4F46E5" />
          <Text style={styles.cardTitle}>
            {editingClass ? `Rename "${editingClass.name}"` : 'Create Class / Batch'}
          </Text>
        </View>
        <Text style={styles.cardDesc}>
          Create classes like Class 11, Class 12, etc. Every tab (Students, Notices, Timetable, Exams) uses this list as a mandatory dropdown.
        </Text>

        <Text style={styles.label}>CLASS / BATCH NAME *</Text>
        <TextInput
          style={styles.input}
          placeholder="e.g. Class 11 or Class 12"
          value={className}
          onChangeText={setClassName}
        />

        <Text style={styles.label}>DESCRIPTION (OPTIONAL)</Text>
        <TextInput
          style={styles.input}
          placeholder="e.g. Science & NEET Morning Batch"
          value={classDesc}
          onChangeText={setClassDesc}
        />

        <View style={{ flexDirection: 'row', gap: 10 }}>
          {editingClass && (
            <TouchableOpacity style={styles.cancelBtn} onPress={resetForm}>
              <Text style={styles.cancelBtnText}>Cancel</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity
            style={[styles.primaryBtn, { flex: 1 }]}
            onPress={handleSaveClass}
            disabled={submitting}
          >
            {submitting ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={styles.primaryBtnText}>
                {editingClass ? 'Save Class Name' : '+ Create Class / Batch'}
              </Text>
            )}
          </TouchableOpacity>
        </View>
      </View>

      <Text style={styles.sectionTitle}>
        Configured Classes & Student Groups ({classesList.length})
      </Text>

      {classesList.length === 0 ? (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyTitle}>No Classes Created Yet</Text>
          <Text style={styles.emptyDesc}>
            Create your first class (e.g. Class 11, Class 12) above to group students cleanly.
          </Text>
        </View>
      ) : (
        classesList.map((cls) => (
          <View key={cls.id} style={styles.classCard}>
            <View style={styles.classHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.className}>{cls.name}</Text>
                {!!cls.description && <Text style={styles.classDesc}>{cls.description}</Text>}
              </View>
              <View style={styles.countPill}>
                <Text style={styles.countPillText}>{cls.student_count || 0} Students</Text>
              </View>
            </View>

            {(cls.students || []).length > 0 && (
              <View style={styles.chipsWrap}>
                {cls.students.slice(0, 8).map((s) => (
                  <View key={s.student_id} style={styles.studentChip}>
                    <Text style={styles.studentChipText}>
                      #{s.student_id} {s.name}
                    </Text>
                  </View>
                ))}
                {cls.students.length > 8 && (
                  <Text style={styles.moreText}>+{cls.students.length - 8} more</Text>
                )}
              </View>
            )}

            <View style={styles.actionsRow}>
              <TouchableOpacity
                style={styles.groupBtn}
                onPress={() => openGroupingModal(cls)}
              >
                <Text style={styles.groupBtnText}>Group Students</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.editBtn}
                onPress={() => {
                  setEditingClass(cls);
                  setClassName(cls.name || '');
                  setClassDesc(cls.description || '');
                }}
              >
                <Text style={styles.editBtnText}>Rename</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.delBtn}
                onPress={() => handleDeleteClass(cls)}
              >
                <Text style={styles.delBtnText}>Delete</Text>
              </TouchableOpacity>
            </View>
          </View>
        ))
      )}

      {/* Group Students Checklist Modal */}
      <Modal
        visible={!!groupingClass}
        transparent
        animationType="slide"
        onRequestClose={() => setGroupingClass(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.modalTitle}>
                  Group Students • {groupingClass?.name}
                </Text>
                <Text style={styles.modalSub}>
                  Tap students to add or remove from this class ({selectedIds.size} selected)
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setGroupingClass(null)}
                style={styles.closeBtn}
              >
                <Text style={{ fontWeight: '800', color: '#475569' }}>✕</Text>
              </TouchableOpacity>
            </View>

            <TextInput
              style={styles.input}
              placeholder="Search student name, ID, or current class..."
              value={groupSearch}
              onChangeText={setGroupSearch}
            />

            <ScrollView style={{ maxHeight: 360 }} showsVerticalScrollIndicator>
              {filteredStudentsForGroup.length === 0 ? (
                <Text style={{ textAlign: 'center', color: '#94A3B8', paddingVertical: 20 }}>
                  No students found.
                </Text>
              ) : (
                filteredStudentsForGroup.map((st) => {
                  const checked = selectedIds.has(st.student_id);
                  return (
                    <TouchableOpacity
                      key={st.student_id}
                      onPress={() => toggleStudent(st.student_id)}
                      style={[styles.checkRow, checked && styles.checkRowActive]}
                    >
                      <View style={[styles.checkBox, checked && styles.checkBoxActive]}>
                        {checked && <Text style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '900' }}>✓</Text>}
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.checkName}>
                          #{st.student_id} {st.name}
                        </Text>
                        <Text style={styles.checkMeta}>
                          Current Class: {st.grade || 'Unassigned'}
                        </Text>
                      </View>
                    </TouchableOpacity>
                  );
                })
              )}
            </ScrollView>

            <TouchableOpacity
              style={[styles.primaryBtn, { marginTop: 12 }]}
              onPress={handleSaveGrouping}
              disabled={savingGroup}
            >
              {savingGroup ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.primaryBtnText}>Save Class Grouping</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, paddingBottom: 110 },
  formCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 18,
  },
  cardTitle: { fontSize: 16, fontWeight: '800', color: '#0F172A', marginLeft: 8 },
  cardDesc: { fontSize: 12, color: '#64748B', marginBottom: 12 },
  label: { fontSize: 10, fontWeight: '800', color: '#64748B', marginBottom: 5, letterSpacing: 0.4 },
  input: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
    color: '#0F172A',
    marginBottom: 10,
  },
  primaryBtn: {
    backgroundColor: '#4F46E5',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  primaryBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  cancelBtn: {
    backgroundColor: '#F1F5F9',
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 16,
    justifyContent: 'center',
  },
  cancelBtnText: { color: '#475569', fontSize: 13, fontWeight: '700' },
  sectionTitle: { fontSize: 14, fontWeight: '800', color: '#1E293B', marginBottom: 10 },
  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  emptyTitle: { fontSize: 14, fontWeight: '800', color: '#1E293B' },
  emptyDesc: { fontSize: 12, color: '#64748B', textAlign: 'center', marginTop: 4 },
  classCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 10,
  },
  classHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  className: { fontSize: 15, fontWeight: '800', color: '#0F172A' },
  classDesc: { fontSize: 11, color: '#64748B', marginTop: 2 },
  countPill: {
    backgroundColor: '#EEF2FF',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  countPillText: { fontSize: 11, fontWeight: '800', color: '#4338CA' },
  chipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  studentChip: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  studentChipText: { fontSize: 11, fontWeight: '700', color: '#334155' },
  moreText: { fontSize: 11, color: '#64748B', alignSelf: 'center', fontWeight: '700' },
  actionsRow: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 10 },
  groupBtn: {
    backgroundColor: '#4F46E5',
    borderRadius: 9,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  groupBtnText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  editBtn: {
    backgroundColor: '#F1F5F9',
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  editBtnText: { color: '#334155', fontSize: 11, fontWeight: '700' },
  delBtn: {
    backgroundColor: '#FEF2F2',
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  delBtnText: { color: '#DC2626', fontSize: 11, fontWeight: '800' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15,23,42,0.55)',
    justifyContent: 'center',
    padding: 16,
  },
  modalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 22,
    padding: 18,
    maxHeight: '85%',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderColor: '#E2E8F0',
    paddingBottom: 10,
    marginBottom: 10,
  },
  modalTitle: { fontSize: 16, fontWeight: '800', color: '#0F172A' },
  modalSub: { fontSize: 11, color: '#64748B', marginTop: 2 },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 6,
    gap: 10,
  },
  checkRowActive: { backgroundColor: '#EEF2FF', borderColor: '#6366F1' },
  checkBox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: '#94A3B8',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
  },
  checkBoxActive: { backgroundColor: '#4F46E5', borderColor: '#4F46E5' },
  checkName: { fontSize: 13, fontWeight: '800', color: '#0F172A' },
  checkMeta: { fontSize: 11, color: '#64748B' },
});
