import React, {
    useEffect,
    useRef,
    useState
} from 'react';

import {
    View,
    Text,
    TextInput,
    TouchableOpacity,
    ActivityIndicator,
    StyleSheet,
    ScrollView,
    KeyboardAvoidingView,
    Platform
} from 'react-native';

import { SafeAreaView } from 'react-native-safe-area-context';
import EmailOtpScreen from '../components/EmailOtpScreen';
import { API_BASE_URL } from '../apiConfig';

async function request(path, body, token) {
    const controller = new AbortController();

    const timer = setTimeout(
        () => controller.abort(),
        25000
    );

    try {
        const response = await fetch(
            API_BASE_URL +
            '/auth/email-verification/' +
            path,
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: 'Bearer ' + token
                },
                body: JSON.stringify(body),
                signal: controller.signal
            }
        );

        const data = await response.json()
            .catch(() => null);

        if (response.status === 401) {
            return {
                ok: false,
                code: 'UNAUTHORIZED'
            };
        }

        if (response.status === 429) {
            const retry = Number(
                data?.retryAfter ||
                response.headers.get('Retry-After') ||
                60
            );

            return {
                ok: false,
                code: 'RATE_LIMITED',
                retryAfter:
                    Number.isFinite(retry) && retry > 0
                        ? Math.min(3600, retry)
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

export default function EmailVerificationScreen({
    email,
    token,
    onBack,
    onSuccess,
    onUnauthorized
}) {
    const [password, setPassword] = useState('');
    const [visible, setVisible] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [session, setSession] = useState(null);
    const [deadline, setDeadline] = useState(0);
    const [clock, setClock] = useState(Date.now);

    const passwordRef = useRef('');
    const busyRef = useRef(false);
    const mounted = useRef(true);
    const deadlineRef = useRef(0);

    useEffect(() => {
        mounted.current = true;

        const timer = setInterval(
            () => setClock(Date.now()),
            500
        );

        return () => {
            mounted.current = false;
            passwordRef.current = '';
            clearInterval(timer);
        };
    }, []);

    const remaining = Math.max(
        0,
        Math.ceil((deadline - clock) / 1000)
    );

    async function callApi(path, body) {
        const result = await request(path, body, token);

        if (
            mounted.current &&
            result.code === 'UNAUTHORIZED'
        ) {
            passwordRef.current = '';
            setPassword('');
            onUnauthorized?.();
        }

        return result;
    }

    async function sendOtp(currentPassword) {
        const remainingSeconds = Math.ceil(
            (deadlineRef.current - Date.now()) / 1000
        );

        if (remainingSeconds > 0) {
            return {
                ok: false,
                code: 'RATE_LIMITED',
                retryAfter: remainingSeconds
            };
        }

        const result = await callApi(
            'request-otp',
            { password: currentPassword }
        );

        if (
            result.ok === true &&
            !/^[a-f0-9]{32}$/.test(
                result.challengeId || ''
            )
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

            deadlineRef.current = Date.now() +
                (
                    Number.isFinite(seconds) &&
                    seconds > 0
                        ? Math.min(3600, seconds)
                        : 60
                ) * 1000;

            if (mounted.current) {
                setDeadline(deadlineRef.current);
            }
        }

        return result;
    }

    async function startVerification() {
        if (
            busyRef.current ||
            !password ||
            !token ||
            remaining > 0
        ) {
            return;
        }

        busyRef.current = true;
        setBusy(true);
        setError('');

        try {
            const result = await sendOtp(password);

            if (!mounted.current) return;

            if (result.ok === true) {
                passwordRef.current = password;
                setPassword('');
                setVisible(false);

                setSession({
                    challengeId: result.challengeId,
                    expiresIn: result.expiresIn || 300,
                    resendAfter: result.resendAfter || 60
                });

            } else if (
                result.code === 'RATE_LIMITED'
            ) {
                setError(
                    'Vui l\u00f2ng ch\u1edd tr\u01b0\u1edbc khi g\u1eedi l\u1ea1i.'
                );

            } else if (
                result.code === 'ACCOUNT_NOT_ELIGIBLE'
            ) {
                setError(
                    'M\u1eadt kh\u1ea9u kh\u00f4ng \u0111\u00fang ho\u1eb7c t\u00e0i kho\u1ea3n kh\u00f4ng th\u1ec3 x\u00e1c minh.'
                );

            } else {
                setError(
                    'Kh\u00f4ng th\u1ec3 g\u1eedi m\u00e3. Vui l\u00f2ng th\u1eed l\u1ea1i.'
                );
            }

        } catch {
            if (mounted.current) {
                setError(
                    'Kh\u00f4ng th\u1ec3 k\u1ebft n\u1ed1i m\u00e1y ch\u1ee7.'
                );
            }
        } finally {
            busyRef.current = false;

            if (mounted.current) {
                setBusy(false);
            }
        }
    }

    if (session) {
        return (
            <EmailOtpScreen
                email={email}
                initialChallengeId={session.challengeId}
                initialExpiresIn={session.expiresIn}
                initialResendAfter={session.resendAfter}
                purpose="EMAIL_VERIFICATION"
                onVerify={({ challengeId, otp }) =>
                    callApi(
                        'verify-otp',
                        { challengeId, otp }
                    )
                }
                onResend={() =>
                    sendOtp(passwordRef.current)
                }
                onSuccess={result => {
                    passwordRef.current = '';
                    setPassword('');
                    onSuccess?.(result);
                }}
                onBack={() => {
                    passwordRef.current = '';
                    setPassword('');
                    setSession(null);
                    setError('');
                }}
            />
        );
    }

    return (
        <SafeAreaView style={styles.root}>
            <KeyboardAvoidingView
                style={styles.root}
                behavior={
                    Platform.OS === 'ios'
                        ? 'padding'
                        : undefined
                }
            >
                <ScrollView
                    contentContainerStyle={styles.content}
                    keyboardShouldPersistTaps="handled"
                >
                    <TouchableOpacity
                        disabled={busy}
                        onPress={onBack}
                    >
                        <Text style={styles.back}>
                            {'\u2190 Quay l\u1ea1i'}
                        </Text>
                    </TouchableOpacity>

                    <Text style={styles.brand}>
                        CineNow
                    </Text>

                    <Text style={styles.title}>
                        {'X\u00e1c minh email'}
                    </Text>

                    <Text style={styles.description}>
                        {'X\u00e1c nh\u1eadn m\u1eadt kh\u1ea9u hi\u1ec7n t\u1ea1i \u0111\u1ec3 nh\u1eadn m\u00e3 OTP qua email.'}
                    </Text>

                    <Text style={styles.email}>
                        {email}
                    </Text>

                    <Text style={styles.label}>
                        {'M\u1eadt kh\u1ea9u hi\u1ec7n t\u1ea1i'}
                    </Text>

                    <View style={styles.passwordRow}>
                        <TextInput
                            style={styles.input}
                            value={password}
                            onChangeText={setPassword}
                            secureTextEntry={!visible}
                            editable={!busy}
                            autoCapitalize="none"
                            autoCorrect={false}
                            textContentType="password"
                            placeholder={'Nh\u1eadp m\u1eadt kh\u1ea9u'}
                            placeholderTextColor="#888888"
                        />

                        <TouchableOpacity
                            disabled={busy}
                            onPress={() =>
                                setVisible(value => !value)
                            }
                        >
                            <Text style={styles.toggle}>
                                {visible
                                    ? '\u1ea8n'
                                    : 'Hi\u1ec7n'}
                            </Text>
                        </TouchableOpacity>
                    </View>

                    {!!error && (
                        <Text style={styles.error}>
                            {error}
                        </Text>
                    )}

                    <TouchableOpacity
                        disabled={
                            busy ||
                            !password ||
                            remaining > 0
                        }
                        onPress={startVerification}
                        style={[
                            styles.button,
                            (
                                busy ||
                                !password ||
                                remaining > 0
                            ) && styles.disabled
                        ]}
                    >
                        {busy ? (
                            <ActivityIndicator
                                color="#FFFFFF"
                            />
                        ) : (
                            <Text style={styles.buttonText}>
                                {remaining > 0
                                    ? 'Ch\u1edd ' +
                                      remaining + 's'
                                    : 'G\u1eedi m\u00e3 OTP'}
                            </Text>
                        )}
                    </TouchableOpacity>
                </ScrollView>
            </KeyboardAvoidingView>
        </SafeAreaView>
    );
}

const styles = StyleSheet.create({
    root: {
        flex: 1,
        backgroundColor: '#0B0B0B'
    },
    content: {
        flexGrow: 1,
        padding: 24
    },
    back: {
        color: '#FFFFFF',
        fontSize: 16,
        paddingVertical: 12
    },
    brand: {
        color: '#E50914',
        fontSize: 30,
        fontWeight: '800',
        textAlign: 'center',
        marginTop: 30
    },
    title: {
        color: '#FFFFFF',
        fontSize: 26,
        fontWeight: '700',
        textAlign: 'center',
        marginTop: 24
    },
    description: {
        color: '#AAAAAA',
        fontSize: 15,
        lineHeight: 23,
        textAlign: 'center',
        marginTop: 12
    },
    email: {
        color: '#FFFFFF',
        fontSize: 16,
        fontWeight: '600',
        textAlign: 'center',
        marginVertical: 20
    },
    label: {
        color: '#FFFFFF',
        fontSize: 14,
        marginTop: 18,
        marginBottom: 10
    },
    passwordRow: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: '#191919',
        borderColor: '#393939',
        borderWidth: 1,
        borderRadius: 12,
        paddingHorizontal: 15
    },
    input: {
        flex: 1,
        color: '#FFFFFF',
        fontSize: 16,
        minHeight: 56,
        fontWeight: '400',
        fontFamily: Platform.OS === 'android'
            ? 'sans-serif'
            : 'System'
    },
    toggle: {
        color: '#E50914',
        fontWeight: '700',
        padding: 12
    },
    error: {
        color: '#FF6565',
        lineHeight: 21,
        marginTop: 15
    },
    button: {
        backgroundColor: '#E50914',
        minHeight: 56,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
        marginTop: 24
    },
    buttonText: {
        color: '#FFFFFF',
        fontSize: 16,
        fontWeight: '700'
    },
    disabled: {
        opacity: 0.45
    }
});
