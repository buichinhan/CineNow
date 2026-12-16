import { CUSTOMER_EMAIL_AUTH_ENABLED } from './utils/customerEmailAuthConfig';
import React, { useState, useRef } from 'react';
import EmailOtpScreen from './components/EmailOtpScreen';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  StatusBar,
  ScrollView,
  Alert,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { API_BASE_URL } from './apiConfig';


const API_URL = API_BASE_URL;

const EMAIL_OTP_ENABLED = CUSTOMER_EMAIL_AUTH_ENABLED;

async function registrationOtpRequest(path, body) {
    const controller = new AbortController();

    const timer = setTimeout(
        () => controller.abort(),
        25000
    );

    try {
        const response = await fetch(
            API_URL + '/auth/register/' + path,
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(body),
                signal: controller.signal
            }
        );

        const data = await response.json()
            .catch(() => null);

        if (response.status === 429) {
            const retryAfter = Number(
                data?.retryAfter ||
                response.headers.get('Retry-After') ||
                60
            );

            return {
                ok: false,
                code: 'RATE_LIMITED',
                retryAfter:
                    Number.isFinite(retryAfter) &&
                    retryAfter > 0
                        ? Math.min(3600, retryAfter)
                        : 60
            };
        }

        if (!response.ok || data?.ok !== true) {
            return {
                ok: false,
                code: response.status >= 500
                    ? 'SERVICE_UNAVAILABLE'
                    : data?.code || 'INVALID_REQUEST'
            };
        }

        return data;

    } finally {
        clearTimeout(timer);
    }
}


export default function Register({ onLogin, onRegisterSuccess }) {
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

const [loading, setLoading] = useState(false);

  const [otpSession, setOtpSession] = useState(null);

  const requestBusy = useRef(false);
  const registrationDraft = useRef(null);
  const nextRequestAt = useRef(0);

  async function requestRegistrationOtp(draft) {
    const remaining = Math.ceil(
      (nextRequestAt.current - Date.now()) / 1000
    );

    if (remaining > 0) {
      return {
        ok: false,
        code: 'RATE_LIMITED',
        retryAfter: remaining
      };
    }

    const result = await registrationOtpRequest(
      'request-otp',
      draft
    );

    if (
      result.ok === true &&
      !/^[a-f0-9]{32}$/.test(result.challengeId || '')
    ) {
      return {
        ok: false,
        code: 'SERVICE_UNAVAILABLE'
      };
    }

    if (
      result.ok === true ||
      result.code === 'RATE_LIMITED'
    ) {
      const seconds = Number(
        result.ok
          ? result.resendAfter || 60
          : result.retryAfter || 60
      );

      nextRequestAt.current =
        Date.now() +
        (
          Number.isFinite(seconds) && seconds > 0
            ? Math.min(3600, seconds)
            : 60
        ) * 1000;
    }

    return result;
  }

  function finishOtpRegistration() {
    registrationDraft.current = null;

    setOtpSession(null);
    setPassword('');
    setConfirmPassword('');

    Alert.alert(
      'Th\u00e0nh c\u00f4ng',
      'T\u1ea1o t\u00e0i kho\u1ea3n CineNow th\u00e0nh c\u00f4ng! B\u1ea1n c\u00f3 th\u1ec3 \u0111\u0103ng nh\u1eadp.',
      [{
        text: '\u0110\u0103ng nh\u1eadp',
        onPress: () => {
          if (onRegisterSuccess) {
            onRegisterSuccess();
          } else {
            onLogin?.();
          }
        }
      }],
      { cancelable: false }
    );
  }



const handleRegister = async () => {
    if (requestBusy.current || loading) return;


    if (
      !fullName.trim() ||
      !email.trim() ||
      !phone.trim() ||
      !password ||
      !confirmPassword
    ) {
      Alert.alert('Thông báo', 'Vui lòng nhập đầy đủ thông tin.');
      return;
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
  Alert.alert('Thông báo', 'Email chưa đúng định dạng.');
  return;
}

    if (!/^\d{10,11}$/.test(phone.trim())) {
      Alert.alert(
        'Thông báo',
        'Số điện thoại phải gồm 10 hoặc 11 chữ số.',
      );
      return;
    }

    if (password.length < 8) {
      Alert.alert(
        'Thông báo',
        'Mật khẩu phải có ít nhất 8 ký tự.',
      );
      return;
    }

    if (password !== confirmPassword) {
      Alert.alert(
        'Thông báo',
        'Mật khẩu xác nhận không khớp.',
      );
      return;
    }


if (EMAIL_OTP_ENABLED) {
      requestBusy.current = true;
      setLoading(true);

      try {
        const draft = {
          fullName: fullName.trim(),
          email: email.trim().toLowerCase(),
          phone: phone.trim(),
          password
        };

        const result = await requestRegistrationOtp(
          draft
        );

        if (result.ok !== true) {
          Alert.alert(
            'Th\u00f4ng b\u00e1o',
            result.code === 'RATE_LIMITED'
              ? 'Vui l\u00f2ng ch\u1edd ' +
                result.retryAfter +
                ' gi\u00e2y tr\u01b0\u1edbc khi g\u1eedi l\u1ea1i.'
              : 'Kh\u00f4ng th\u1ec3 g\u1eedi m\u00e3. Vui l\u00f2ng ki\u1ec3m tra th\u00f4ng tin v\u00e0 th\u1eed l\u1ea1i.'
          );

          return;
        }

        registrationDraft.current = draft;

        setOtpSession({
          email: draft.email,
          challengeId: result.challengeId,
          expiresIn: result.expiresIn || 300,
          resendAfter: result.resendAfter || 60
        });

      } catch {
        Alert.alert(
          'L\u1ed7i k\u1ebft n\u1ed1i',
          'Kh\u00f4ng th\u1ec3 k\u1ebft n\u1ed1i m\u00e1y ch\u1ee7. Vui l\u00f2ng th\u1eed l\u1ea1i.'
        );
      } finally {
        requestBusy.current = false;
        setLoading(false);
      }

      return;
    }

    try {
      setLoading(true);


      const response = await fetch(`${API_URL}/auth/register`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          fullName: fullName.trim(),
          email: email.trim().toLowerCase(),
          phone: phone.trim(),
          password,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        Alert.alert(
          'Đăng ký chưa thành công',
          data.message || 'Vui lòng thử lại.',
        );
        return;
      }

      Alert.alert(
        'Thành công',
        'Tạo tài khoản CineNow thành công! Bạn có thể đăng nhập.',
        [
          {
            text: 'Đăng nhập',
            onPress: () => {
              if (onRegisterSuccess) {
                onRegisterSuccess();
              } else if (onLogin) {
                onLogin();
              }
            },
          },
        ],
      );
    } catch (error) {
      console.warn('CineNow: Lỗi API đăng ký:', error.message);
      Alert.alert(
        'Không kết nối được máy chủ',
        'Vui lòng kiểm tra Internet hoặc thử lại sau.',
      );
    } finally {
      setLoading(false);
    }
  };


if (EMAIL_OTP_ENABLED && otpSession) {
    return (
      <EmailOtpScreen
        email={otpSession.email}
        initialChallengeId={otpSession.challengeId}
        initialExpiresIn={otpSession.expiresIn}
        initialResendAfter={otpSession.resendAfter}
        purpose="REGISTRATION"
        onVerify={body =>
          registrationOtpRequest('verify-otp', body)
        }
        onResend={() => {
          if (!registrationDraft.current) {
            return Promise.resolve({
              ok: false,
              code: 'INVALID_REQUEST'
            });
          }

          return requestRegistrationOtp(
            registrationDraft.current
          );
        }}
        onSuccess={finishOtpRegistration}
        onBack={() => {
          registrationDraft.current = null;
          setOtpSession(null);
        }}
      />
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <StatusBar barStyle="light-content" backgroundColor="#0B0B0B" />

      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.logoRow}>
          <View style={styles.logoIcon}>
            <Text style={styles.playIcon}>▶</Text>
          </View>

          <Text style={styles.logoText}>
            Cine<Text style={styles.logoRed}>Now</Text>
          </Text>
        </View>

        <Text style={styles.title}>Tạo tài khoản</Text>

        <Text style={styles.subtitle}>
          Đăng ký một lần, đặt vé trong vài chạm.
        </Text>

        <Text style={styles.label}>Họ và tên</Text>

        <TextInput
          style={styles.input}
          placeholder="Nhập họ và tên"
          placeholderTextColor="#777777"
          value={fullName}
          onChangeText={setFullName}
          autoCapitalize="words"
          returnKeyType="next"
        />

        <Text style={styles.label}>Email</Text>

        <TextInput
          style={styles.input}
          placeholder="example@email.com"
          placeholderTextColor="#777777"
          value={email}
          onChangeText={setEmail}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="next"
        />

        <Text style={styles.label}>Số điện thoại</Text>

        <TextInput
          style={styles.input}
          placeholder="Nhập số điện thoại"
          placeholderTextColor="#777777"
          value={phone}
          onChangeText={setPhone}
          keyboardType="phone-pad"
          maxLength={11}
          returnKeyType="next"
        />

        <Text style={styles.label}>Mật khẩu</Text>

        <View style={styles.passwordContainer}>
          <TextInput
            style={styles.passwordInput}
            placeholder="Ít nhất 8 ký tự"
            placeholderTextColor="#777777"
            value={password}
            onChangeText={setPassword}
            secureTextEntry={!showPassword}
            autoCapitalize="none"
            returnKeyType="next"
          />

          <TouchableOpacity
            onPress={() => setShowPassword(!showPassword)}
            activeOpacity={0.7}
          >
            <Text style={styles.showPassword}>
              {showPassword ? 'ẨN' : 'HIỆN'}
            </Text>
          </TouchableOpacity>
        </View>

        <Text style={styles.passwordHint}>
          {password.length >= 8
            ? '✓ Độ dài mật khẩu hợp lệ'
            : 'Mật khẩu cần ít nhất 8 ký tự'}
        </Text>

        <Text style={styles.label}>Xác nhận mật khẩu</Text>

        <View style={styles.passwordContainer}>
          <TextInput
            style={styles.passwordInput}
            placeholder="Nhập lại mật khẩu"
            placeholderTextColor="#777777"
            value={confirmPassword}
            onChangeText={setConfirmPassword}
            secureTextEntry={!showConfirmPassword}
            autoCapitalize="none"
            returnKeyType="done"
            onSubmitEditing={handleRegister}
          />

          <TouchableOpacity
            onPress={() =>
              setShowConfirmPassword(!showConfirmPassword)
            }
            activeOpacity={0.7}
          >
            <Text style={styles.showPassword}>
              {showConfirmPassword ? 'ẨN' : 'HIỆN'}
            </Text>
          </TouchableOpacity>
        </View>

        <TouchableOpacity
          style={[
            styles.registerButton,
            loading && styles.disabledButton,
          ]}
          onPress={handleRegister}
          disabled={loading}
          activeOpacity={0.8}
        >
          {loading ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <Text style={styles.registerButtonText}>ĐĂNG KÝ</Text>
          )}
        </TouchableOpacity>

        <Text style={styles.terms}>
          Bằng việc đăng ký, bạn đồng ý với các điều khoản sử dụng CineNow.
        </Text>

        <View style={styles.loginRow}>
          <Text style={styles.loginText}>Đã có tài khoản? </Text>

          <TouchableOpacity onPress={onLogin} activeOpacity={0.7}>
            <Text style={styles.loginLink}>Đăng nhập</Text>
          </TouchableOpacity>
        </View>

        <Text style={styles.footer}>
          CineNow · Trải nghiệm điện ảnh trọn vẹn
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0B0B0B',
  },

  content: {
    flexGrow: 1,
    paddingHorizontal: 25,
    paddingTop: 45,
    paddingBottom: 30,
  },

  logoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 28,
  },

  logoIcon: {
    width: 36,
    height: 36,
    borderRadius: 9,
    backgroundColor: '#E50914',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 8,
  },

  playIcon: {
    color: '#FFFFFF',
    fontSize: 19,
    fontWeight: 'bold',
  },

  logoText: {
    color: '#FFFFFF',
    fontSize: 27,
    fontWeight: '800',
  },

  logoRed: {
    color: '#E50914',
  },

  title: {
    color: '#FFFFFF',
    fontSize: 27,
    fontWeight: '800',
    marginBottom: 8,
  },

  subtitle: {
    color: '#999999',
    fontSize: 13,
    lineHeight: 20,
    marginBottom: 20,
  },

  label: {
    color: '#EEEEEE',
    fontSize: 13,
    fontWeight: '600',
    marginBottom: 8,
  },

  input: {
    height: 48,
    borderWidth: 1,
    borderColor: '#333333',
    borderRadius: 10,
    backgroundColor: '#171717',
    paddingHorizontal: 14,
    color: '#FFFFFF',
    fontSize: 14,
    marginBottom: 15,
  },

  passwordContainer: {
    height: 48,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#333333',
    borderRadius: 10,
    backgroundColor: '#171717',
    paddingHorizontal: 14,
    marginBottom: 8,
  },

  passwordInput: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 14,
    paddingVertical: 0,
  },

  showPassword: {
    color: '#E50914',
    fontSize: 11,
    fontWeight: '800',
    paddingLeft: 10,
    paddingVertical: 10,
  },

  passwordHint: {
    color: '#999999',
    fontSize: 11,
    marginBottom: 15,
  },

  registerButton: {
    height: 50,
    backgroundColor: '#E50914',
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 12,
  },

  disabledButton: {
    opacity: 0.7,
  },

  registerButtonText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
    letterSpacing: 1,
  },

  terms: {
    color: '#777777',
    fontSize: 11,
    lineHeight: 17,
    textAlign: 'center',
    marginTop: 14,
  },

  loginRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 23,
  },

  loginText: {
    color: '#999999',
    fontSize: 13,
  },

  loginLink: {
    color: '#E50914',
    fontSize: 13,
    fontWeight: '700',
  },

  footer: {
    color: '#555555',
    fontSize: 10,
    textAlign: 'center',
    marginTop: 28,
  },
});
