import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  KeyboardAvoidingView,
  ScrollView,
  Platform,
} from 'react-native';

import { API_BASE_URL } from './apiConfig';

const COLORS = {
  background: '#0B0B0B',
  surface: '#171717',
  border: '#333333',
  red: '#E50914',
  white: '#FFFFFF',
  muted: '#AAAAAA',
};

const messages = {
  INVALID_REQUEST: 'Vui lòng kiểm tra lại thông tin.',
  INVALID_OTP: 'Mã OTP không chính xác hoặc đã hết hạn.',
  INVALID_PASSWORD: 'Mật khẩu mới không hợp lệ.',
  INVALID_RESET_TOKEN: 'Phiên đặt lại mật khẩu đã hết hạn.',
  RATE_LIMITED: 'Bạn đã gửi quá nhiều yêu cầu. Vui lòng thử lại sau.',
  SERVICE_UNAVAILABLE: 'Dịch vụ tạm thời không khả dụng.',
};

async function request(path, body, signal) {
  const response = await fetch(
    `${API_BASE_URL}/auth/${path}`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal,
    }
  );

  const data = await response.json().catch(() => ({}));

  if (!data || typeof data !== 'object') {
    throw new Error(messages.SERVICE_UNAVAILABLE);
  }

  if (!response.ok || data.ok !== true) {
    const error = new Error(
      messages[data.code] || 'Không thể thực hiện yêu cầu. Vui lòng thử lại.'
    );
    error.code = response.status === 429
      ? 'RATE_LIMITED'
      : data.code;

    const retryAfter = Number(
      data.retryAfter || response.headers.get('Retry-After')
    );

    error.retryAfter = Number.isFinite(retryAfter)
      ? Math.min(3600, Math.max(1, Math.ceil(retryAfter)))
      : 60;
    throw error;
  }

  return data;
}

export default function ForgotPassword({ onBack }) {
  const [step, setStep] = useState(1);
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [challengeId, setChallengeId] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [deadline, setDeadline] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const busy = useRef(false);
  const controller = useRef(null);

  useEffect(() => {
    return () => controller.current?.abort();
  }, []);

  useEffect(() => {
    const update = () => {
      setSeconds(
        Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
      );
    };

    update();

    const timer = setInterval(update, 1000);

    return () => clearInterval(timer);
  }, [deadline]);

  async function execute(action) {
    if (busy.current) return;

    busy.current = true;
    setLoading(true);
    setError('');

    const abort = new AbortController();
    controller.current = abort;

    const timer = setTimeout(() => abort.abort(), 25000);

    try {
      await action(abort.signal);
    } catch (err) {
      if (err.code === 'INVALID_RESET_TOKEN') {
        setResetToken('');
        setPassword('');
        setConfirmPassword('');
        setOtp('');
        setStep(1);
      }

      setError(
        err.name === 'AbortError'
          ? 'Kết nối quá chậm. Vui lòng thử lại.'
          : err.message
      );
    } finally {
      clearTimeout(timer);
      busy.current = false;
      controller.current = null;
      setLoading(false);
    }
  }

  function sendOtp() {
    if (busy.current || Date.now() < deadline) return;

    const normalized = email.trim().toLowerCase();

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
      setError('Vui lòng nhập địa chỉ email hợp lệ.');
      return;
    }

    execute(async signal => {
      let data;

      try {
        data = await request(
          'forgot-password',
          { email: normalized },
          signal
        );
      } catch (err) {
        if (err.code === 'RATE_LIMITED') {
          setDeadline(Date.now() + err.retryAfter * 1000);
          setSeconds(err.retryAfter);
        }
        throw err;
      }

      if (!/^[a-f0-9]{32}$/.test(data.challengeId)) {
        throw new Error('Phản hồi máy chủ không hợp lệ.');
      }

      setEmail(normalized);
      setChallengeId(data.challengeId);
      setOtp('');
      setDeadline(
        Date.now() + Math.max(60, Number(data.resendAfter) || 60) * 1000
      );
      setStep(2);
    });
  }

  function verifyOtp() {
    if (!/^\d{6}$/.test(otp)) {
      setError('Vui lòng nhập đủ 6 chữ số.');
      return;
    }

    execute(async signal => {
      const data = await request(
        'verify-reset-otp',
        { email, challengeId, otp },
        signal
      );

      if (!/^[a-f0-9]{64}$/.test(data.resetToken)) {
        throw new Error('Phản hồi máy chủ không hợp lệ.');
      }

      setResetToken(data.resetToken);
      setOtp('');
      setChallengeId('');
      setStep(3);
    });
  }

  function resetPassword() {
    if (password.length < 8 || !password.trim()) {
      setError('Mật khẩu phải có ít nhất 8 ký tự.');
      return;
    }

    if (password !== confirmPassword) {
      setError('Mật khẩu xác nhận không trùng khớp.');
      return;
    }

    execute(async signal => {
      await request(
        'reset-password',
        { resetToken, newPassword: password },
        signal
      );

      setResetToken('');
      setPassword('');
      setConfirmPassword('');
      setEmail('');
      setStep(4);
    });
  }

  const titles = [
    'Quên mật khẩu',
    'Xác thực OTP',
    'Đặt lại mật khẩu',
    'Thành công!',
  ];

  const descriptions = [
    'Nhập email đã đăng ký tài khoản CineNow.',
    'Nếu tài khoản đủ điều kiện, mã xác thực sẽ được gửi đến email của bạn.',
    'Tạo mật khẩu mới để bảo vệ tài khoản.',
    'Mật khẩu của bạn đã được cập nhật. Vui lòng đăng nhập lại.',
  ];

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={styles.logo}>CINENOW</Text>

        {step < 4 && (
          <View style={styles.progress}>
            {[1, 2, 3].map(number => (
              <View
                key={number}
                style={[
                  styles.progressBar,
                  number <= step && styles.progressActive,
                ]}
              />
            ))}
          </View>
        )}

        <Text style={styles.title}>{titles[step - 1]}</Text>
        <Text style={styles.description}>
          {descriptions[step - 1]}
        </Text>

        {step === 1 && (
          <TextInput
            style={styles.input}
            placeholder="Email đã đăng ký"
            placeholderTextColor="#777777"
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
            editable={!loading}
            value={email}
            onChangeText={setEmail}
          />
        )}

        {step === 2 && (
          <>
            <Text style={styles.email}>{email}</Text>

            <TextInput
              style={[styles.input, styles.otp]}
              placeholder="000000"
              placeholderTextColor="#555555"
              keyboardType="number-pad"
              autoComplete="one-time-code"
              maxLength={6}
              editable={!loading}
              value={otp}
              onChangeText={value =>
                setOtp(value.replace(/[^0-9]/g, ''))
              }
            />

            <Text style={styles.hint}>
              Mã xác thực có hiệu lực trong 5 phút.
            </Text>

            <TouchableOpacity
              disabled={seconds > 0 || loading}
              onPress={sendOtp}
            >
              <Text style={styles.link}>
                {seconds > 0
                  ? `Gửi lại mã sau ${seconds}s`
                  : 'Gửi lại mã OTP'}
              </Text>
            </TouchableOpacity>
          </>
        )}

        {step === 3 && (
          <>
            <TextInput
              style={[styles.input, styles.passwordInput]}
              placeholder="Mật khẩu mới"
              placeholderTextColor="#AAAAAA"
              secureTextEntry={!visible}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="new-password"
              editable={!loading}
              value={password}
              onChangeText={setPassword}
            />

            <TextInput
              style={[styles.input, styles.passwordInput]}
              placeholder="Xác nhận mật khẩu mới"
              placeholderTextColor="#AAAAAA"
              secureTextEntry={!visible}
              autoCapitalize="none"
              autoCorrect={false}
              editable={!loading}
              value={confirmPassword}
              onChangeText={setConfirmPassword}
            />

            <TouchableOpacity onPress={() => setVisible(v => !v)}>
              <Text style={styles.link}>
                {visible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
              </Text>
            </TouchableOpacity>
          </>
        )}

        {!!error && (
          <Text accessibilityLiveRegion="polite" style={styles.error}>
            {error}
          </Text>
        )}

        <TouchableOpacity
          style={[
            styles.button,
            (loading || (step === 1 && seconds > 0))
              && styles.disabled
          ]}
          disabled={loading || (step === 1 && seconds > 0)}
          onPress={
            step === 1 ? sendOtp :
            step === 2 ? verifyOtp :
            step === 3 ? resetPassword :
            onBack
          }
        >
          {loading ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <Text style={styles.buttonText}>
              {[
                seconds > 0
                  ? `Gửi lại sau ${seconds}s`
                  : 'Gửi mã OTP',
                'Xác nhận OTP',
                'Đổi mật khẩu',
                'Đăng nhập',
              ][step - 1]}
            </Text>
          )}
        </TouchableOpacity>

        {step < 4 && (
          <TouchableOpacity disabled={loading} onPress={onBack}>
            <Text style={styles.back}>Quay lại đăng nhập</Text>
          </TouchableOpacity>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: 28,
    paddingVertical: 60,
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
  },
  logo: {
    color: COLORS.red,
    fontSize: 38,
    fontWeight: '900',
    textAlign: 'center',
    letterSpacing: 2,
    marginBottom: 36,
  },
  progress: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 28,
  },
  progressBar: {
    flex: 1,
    height: 4,
    borderRadius: 4,
    backgroundColor: COLORS.border,
  },
  progressActive: {
    backgroundColor: COLORS.red,
  },
  title: {
    color: COLORS.white,
    fontSize: 27,
    fontWeight: '700',
    marginBottom: 12,
  },
  description: {
    color: COLORS.muted,
    fontSize: 15,
    lineHeight: 23,
    marginBottom: 28,
  },
  input: {
    color: COLORS.white,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 12,
    padding: 16,
    fontSize: 16,
    marginBottom: 16,
  },
  passwordInput: {
    fontFamily: Platform.OS === 'android' ? 'sans-serif' : 'System',
    fontWeight: '400',
    fontSize: 16,
    letterSpacing: 0,
    minHeight: 56,
    textAlignVertical: 'center',
  },
  otp: {
    fontSize: 30,
    letterSpacing: 12,
    textAlign: 'center',
    fontWeight: '700',
  },
  email: {
    color: COLORS.white,
    marginBottom: 16,
  },
  hint: {
    color: COLORS.muted,
    fontSize: 13,
    marginBottom: 16,
  },
  link: {
    color: COLORS.red,
    textAlign: 'right',
    marginBottom: 18,
    fontWeight: '600',
  },
  error: {
    color: '#FF7777',
    fontSize: 14,
    marginBottom: 16,
  },
  button: {
    backgroundColor: COLORS.red,
    padding: 17,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 8,
  },
  buttonText: {
    color: COLORS.white,
    fontWeight: '700',
    fontSize: 16,
  },
  disabled: {
    opacity: 0.6,
  },
  back: {
    color: COLORS.muted,
    textAlign: 'center',
    marginTop: 24,
  },
});