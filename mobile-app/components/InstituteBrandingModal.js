import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Linking,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import TextInput from './StyledTextInput';

/**
 * One-time & Editable Institute Header, Logo & Payslip Details Modal.
 * Prompts faculty once when institute branding is not yet configured; editable anytime later.
 */
export default function InstituteBrandingModal({
  visible,
  serverUrl,
  instituteCode,
  instituteMeta,
  teacherToken,
  isFirstTimePrompt = false,
  onSaved,
  onSkipOrClose,
}) {
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [tagline, setTagline] = useState('');
  const [regNo, setRegNo] = useState('');
  const [signatory, setSignatory] = useState('');
  const [footerNote, setFooterNote] = useState('');
  const [logoPreviewUri, setLogoPreviewUri] = useState(null);
  const [logoBase64, setLogoBase64] = useState(null);
  const [removeLogo, setRemoveLogo] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setName(instituteMeta?.name || '');
    setAddress(instituteMeta?.address || '');
    setContactPhone(instituteMeta?.contact_phone || '');
    setContactEmail(instituteMeta?.contact_email || '');
    setTagline(instituteMeta?.payslip_tagline || '');
    setRegNo(instituteMeta?.payslip_reg_no || '');
    setSignatory(instituteMeta?.payslip_signatory || 'Director / Authorized Signatory');
    setFooterNote(
      instituteMeta?.payslip_footer ||
        'This is an official computer-generated receipt / payslip.'
    );
    setLogoBase64(null);
    setRemoveLogo(false);
    setLogoPreviewUri(
      instituteMeta?.has_logo && instituteMeta?.logo_url
        ? `${serverUrl}${instituteMeta.logo_url}`
        : null
    );
  }, [visible, instituteMeta, serverUrl]);

  const handlePickLogo = async () => {
    const c = (instituteCode || '').trim().toLowerCase();
    let ImagePicker;
    try {
      ImagePicker = require('expo-image-picker');
    } catch (e) {
      ImagePicker = null;
    }

    if (!ImagePicker || !ImagePicker.launchImageLibraryAsync) {
      Alert.alert(
        'Upload via Web Portal',
        'Gallery picker requires a fresh native APK build, or you can upload the institute logo in the web portal right now.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Open Web Portal', onPress: () => Linking.openURL(`${serverUrl}/portal/${c}`) },
        ]
      );
      return;
    }

    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm?.granted) {
        Alert.alert('Permission Required', 'Allow gallery access to upload the institute logo.');
        return;
      }
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions ? ImagePicker.MediaTypeOptions.Images : ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.8,
        base64: true,
      });
      if (res.canceled || !res.assets || !res.assets[0]) return;
      const asset = res.assets[0];
      if (!asset.base64) {
        Alert.alert('Error', 'Unable to read logo image. Try another PNG or JPG file.');
        return;
      }
      setLogoPreviewUri(asset.uri);
      setLogoBase64(asset.base64);
      setRemoveLogo(false);
    } catch (err) {
      Alert.alert('Error', err.message || 'Could not select logo.');
    }
  };

  const handleSave = async () => {
    if (!name.trim()) {
      Alert.alert('Required', 'Please enter the Institute Name for PDF headers.');
      return;
    }
    if (!address.trim() || !contactPhone.trim()) {
      Alert.alert('Required', 'Please enter Institute Address and Contact Phone for payslip & billing PDFs.');
      return;
    }
    const c = (instituteCode || '').trim().toLowerCase();
    if (!c) return;

    setSaving(true);
    try {
      const res = await fetch(`${serverUrl}/api/institutes/${c}/branding`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...(teacherToken ? { 'X-Teacher-Token': teacherToken } : {}),
        },
        body: JSON.stringify({
          name: name.trim(),
          address: address.trim(),
          contact_phone: contactPhone.trim(),
          contact_email: contactEmail.trim(),
          payslip_tagline: tagline.trim(),
          payslip_reg_no: regNo.trim(),
          payslip_signatory: signatory.trim(),
          payslip_footer: footerNote.trim(),
          logo_base64: logoBase64 || undefined,
          remove_logo: removeLogo,
          mark_configured: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'Failed to save institute branding.');
      onSaved && onSaved(data.institute);
      Alert.alert('Header & Logo Saved', 'All PDF receipts and faculty payslips will now use this header and logo.');
    } catch (e) {
      Alert.alert('Error', e.message || 'Unable to save institute header.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={!!visible} transparent animationType="slide" onRequestClose={onSkipOrClose}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={styles.eyebrow}>
                {isFirstTimePrompt ? 'ONE-TIME PDF SETUP' : 'EDIT INSTITUTE HEADER'}
              </Text>
              <Text style={styles.title}>Institute Logo & Payslip Details</Text>
              <Text style={styles.sub}>
                Used as the official letterhead on all Course Fee Receipt & Faculty Payslip PDFs. Editable anytime later.
              </Text>
            </View>
            <TouchableOpacity style={styles.closeBtn} onPress={onSkipOrClose}>
              <Text style={styles.closeText}>✕</Text>
            </TouchableOpacity>
          </View>

          <ScrollView style={{ maxHeight: 490 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator>
            {/* Logo Picker Box */}
            <View style={styles.logoBox}>
              {logoPreviewUri ? (
                <Image source={{ uri: logoPreviewUri }} style={styles.logoImg} resizeMode="contain" />
              ) : (
                <View style={styles.logoPlaceholder}>
                  <Text style={styles.logoPlaceholderText}>
                    {(name || instituteCode || 'I').charAt(0).toUpperCase()}
                  </Text>
                </View>
              )}
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={styles.logoTitle}>Institute Header Logo</Text>
                <Text style={styles.logoSub}>PNG or JPG shown on top-left of every PDF</Text>
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
                  <TouchableOpacity style={styles.pickBtn} onPress={handlePickLogo}>
                    <Text style={styles.pickBtnText}>
                      {logoPreviewUri ? 'Change Logo' : '+ Upload Logo'}
                    </Text>
                  </TouchableOpacity>
                  {logoPreviewUri && (
                    <TouchableOpacity
                      style={styles.removeBtn}
                      onPress={() => {
                        setLogoPreviewUri(null);
                        setLogoBase64(null);
                        setRemoveLogo(true);
                      }}
                    >
                      <Text style={styles.removeBtnText}>Remove</Text>
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            </View>

            <Text style={styles.lbl}>INSTITUTE NAME *</Text>
            <TextInput
              style={styles.input}
              placeholder="e.g. Super 30 Coaching Academy"
              value={name}
              onChangeText={setName}
            />

            <Text style={styles.lbl}>INSTITUTE ADDRESS *</Text>
            <TextInput
              style={[styles.input, { minHeight: 58, textAlignVertical: 'top' }]}
              multiline
              placeholder="Full campus address for receipt/payslip header"
              value={address}
              onChangeText={setAddress}
            />

            <View style={styles.row2}>
              <View style={{ flex: 1 }}>
                <Text style={styles.lbl}>CONTACT PHONE *</Text>
                <TextInput
                  style={styles.input}
                  keyboardType="phone-pad"
                  placeholder="9876543210"
                  value={contactPhone}
                  onChangeText={setContactPhone}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.lbl}>EMAIL (OPTIONAL)</Text>
                <TextInput
                  style={styles.input}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  placeholder="office@institute.com"
                  value={contactEmail}
                  onChangeText={setContactEmail}
                />
              </View>
            </View>

            <Text style={styles.lbl}>TAGLINE / HEADER SUBTITLE (OPTIONAL)</Text>
            <TextInput
              style={styles.input}
              placeholder="e.g. IIT-JEE • NEET • Foundation"
              value={tagline}
              onChangeText={setTagline}
            />

            <View style={styles.row2}>
              <View style={{ flex: 1 }}>
                <Text style={styles.lbl}>REG / GST NO. (OPTIONAL)</Text>
                <TextInput
                  style={styles.input}
                  placeholder="e.g. GSTIN / Reg #1234"
                  value={regNo}
                  onChangeText={setRegNo}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.lbl}>SIGNATORY LABEL</Text>
                <TextInput
                  style={styles.input}
                  placeholder="Director / Principal"
                  value={signatory}
                  onChangeText={setSignatory}
                />
              </View>
            </View>

            <Text style={styles.lbl}>PAYSLIP / RECEIPT FOOTER NOTE</Text>
            <TextInput
              style={styles.input}
              placeholder="Footer note printed at bottom of PDF"
              value={footerNote}
              onChangeText={setFooterNote}
            />
          </ScrollView>

          <View style={styles.actions}>
            {isFirstTimePrompt && (
              <TouchableOpacity style={styles.skipBtn} onPress={onSkipOrClose} disabled={saving}>
                <Text style={styles.skipBtnText}>Skip for Now</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity style={styles.saveBtn} onPress={handleSave} disabled={saving}>
              {saving ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.saveBtnText}>Save Header & Logo</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15,23,42,0.65)',
    justifyContent: 'center',
    padding: 16,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    padding: 18,
    maxHeight: '92%',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    paddingBottom: 10,
  },
  eyebrow: { fontSize: 10, fontWeight: '900', color: '#4F46E5', letterSpacing: 0.7 },
  title: { fontSize: 17, fontWeight: '900', color: '#0F172A', marginTop: 2 },
  sub: { fontSize: 11, color: '#64748B', marginTop: 2, lineHeight: 16 },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 8,
  },
  closeText: { fontSize: 14, fontWeight: '800', color: '#475569' },
  logoBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 16,
    padding: 12,
    marginBottom: 12,
  },
  logoImg: {
    width: 60,
    height: 60,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  logoPlaceholder: {
    width: 60,
    height: 60,
    borderRadius: 12,
    backgroundColor: '#4338CA',
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoPlaceholderText: { color: '#FFFFFF', fontSize: 24, fontWeight: '900' },
  logoTitle: { fontSize: 13, fontWeight: '800', color: '#0F172A' },
  logoSub: { fontSize: 11, color: '#64748B', marginTop: 1 },
  pickBtn: {
    backgroundColor: '#4F46E5',
    borderRadius: 9,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  pickBtnText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  removeBtn: {
    backgroundColor: '#FEE2E2',
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  removeBtnText: { color: '#DC2626', fontSize: 11, fontWeight: '800' },
  lbl: { fontSize: 10, fontWeight: '800', color: '#64748B', marginBottom: 4, letterSpacing: 0.4 },
  input: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 11,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13,
    color: '#0F172A',
    marginBottom: 10,
  },
  row2: { flexDirection: 'row', gap: 8 },
  actions: { flexDirection: 'row', gap: 8, marginTop: 12 },
  skipBtn: {
    flex: 1,
    backgroundColor: '#F1F5F9',
    borderRadius: 14,
    paddingVertical: 13,
    alignItems: 'center',
  },
  skipBtnText: { color: '#475569', fontWeight: '800', fontSize: 13 },
  saveBtn: {
    flex: 2,
    backgroundColor: '#4F46E5',
    borderRadius: 14,
    paddingVertical: 13,
    alignItems: 'center',
  },
  saveBtnText: { color: '#FFFFFF', fontWeight: '900', fontSize: 13 },
});
