import React, {
    useEffect,
    useRef,
    useState
} from 'react';

import {
    ActivityIndicator,
    KeyboardAvoidingView,
    Platform,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    View
} from 'react-native';



const RED = '#E50914';
const BG = '#0B0B0B';

const LABELS = {
    title: 'X\u00e1c th\u1ef1c email',
    description: 'Nh\u1eadp m\u00e3 x\u00e1c th\u1ef1c g\u1ed3m 6 ch\u1eef s\u1ed1 \u0111\u00e3 \u0111\u01b0\u1ee3c g\u1eedi \u0111\u1ebfn email c\u1ee7a b\u1ea1n.',
    confirm: 'X\u00e1c th\u1ef1c v\u00e0 \u0111\u0103ng k\u00fd',
    verify: 'X\u00e1c minh email',
    resend: 'G\u1eedi l\u1ea1i m\u00e3',
    wait: 'G\u1eedi l\u1ea1i m\u00e3 sau ',
    back: 'Quay l\u1ea1i',
    expiry: 'M\u00e3 x\u00e1c th\u1ef1c c\u00f3 hi\u1ec7u l\u1ef1c trong 5 ph\u00fat.',
    expired: 'M\u00e3 x\u00e1c th\u1ef1c \u0111\u00e3 h\u1ebft h\u1ea1n. Vui l\u00f2ng g\u1eedi l\u1ea1i m\u00e3.',
    invalid: 'M\u00e3 OTP kh\u00f4ng h\u1ee3p l\u1ec7 ho\u1eb7c \u0111\u00e3 h\u1ebft h\u1ea1n.',
    network: 'Kh\u00f4ng th\u1ec3 k\u1ebft n\u1ed1i. Vui l\u00f2ng th\u1eed l\u1ea1i.',
    limited: 'B\u1ea1n \u0111\u00e3 thao t\u00e1c qu\u00e1 nhi\u1ec1u l\u1ea7n. Vui l\u00f2ng ch\u1edd.',
    exists: 'Email ho\u1eb7c s\u1ed1 \u0111i\u1ec7n tho\u1ea1i \u0111\u00e3 \u0111\u01b0\u1ee3c s\u1eed d\u1ee5ng.',
    sent: '\u0110\u00e3 y\u00eau c\u1ea7u g\u1eedi m\u00e3 m\u1edbi.'
};

function secondsLeft(deadline) {
    return Math.max(
        0,
        Math.ceil((deadline - Date.now()) / 1000)
    );
}

function formatTime(seconds) {
    return String(Math.floor(seconds / 60))
        .padStart(2, '0') + ':' +
        String(seconds % 60).padStart(2, '0');
}

function retrySeconds(value) {
    const number = Number(value);

    return Number.isFinite(number) && number > 0
        ? Math.min(3600, Math.ceil(number))
        : 60;
}

export default function EmailOtpScreen({
    email,
    initialChallengeId,
    initialExpiresIn = 300,
    initialResendAfter = 60,
    purpose = 'REGISTRATION',
    onVerify,
    onResend,
    onSuccess,
    onBack
}) {
    const [otp, setOtp] = useState('');
    const [challengeId, setChallengeId] =
        useState(initialChallengeId);

    const [expiry, setExpiry] = useState(
        () => Date.now() + initialExpiresIn * 1000
    );

    const [cooldown, setCooldown] = useState(
        () => Date.now() + initialResendAfter * 1000
    );

    const [verifyCooldown, setVerifyCooldown] = useState(0);
    const [clock, setClock] = useState(Date.now);
    const [busy, setBusy] = useState('');
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');

    const inputRef = useRef(null);
    const busyRef = useRef(false);
    const mounted = useRef(true);

    useEffect(() => {
        mounted.current = true;

        const timer = setInterval(
            () => setClock(Date.now()),
            500
        );

        return () => {
            mounted.current = false;
            clearInterval(timer);
        };
    }, []);

    const remaining = Math.max(
        0,
        Math.ceil((cooldown - clock) / 1000)
    );

    const expired = clock >= expiry;
    const verifyBlocked = clock < verifyCooldown;

    async function execute(action) {
        if (busyRef.current) return;

        busyRef.current = true;
        setBusy(action);
        setError('');
        setNotice('');

        try {
            if (action === 'verify') {
                if (
                    otp.length !== 6 ||
                    secondsLeft(expiry) === 0 ||
                    secondsLeft(verifyCooldown) > 0
                ) {
                    return;
                }

                const result = await onVerify({
                    email,
                    challengeId,
                    otp
                });

                if (!mounted.current) return;

                if (result?.ok === true) {
                    onSuccess?.(result);
                    return;
                }

                if (result?.code === 'RATE_LIMITED') {
                    setVerifyCooldown(
                        Date.now() +
                        retrySeconds(result.retryAfter) * 1000
                    );

                    setError(LABELS.limited);
                } else if (
                    result?.code === 'ACCOUNT_EXISTS'
                ) {
                    setError(LABELS.exists);
                } else if (
                    result?.code === 'SERVICE_UNAVAILABLE'
                ) {
                    setError(LABELS.network);
                } else {
                    setError(LABELS.invalid);
                    setOtp('');
                }

            } else {
                if (secondsLeft(cooldown) > 0) return;

                const result = await onResend();

                if (!mounted.current) return;

                if (
                    result?.ok === true &&
                    typeof result.challengeId === 'string' &&
                    /^[a-f0-9]{32}$/.test(result.challengeId)
                ) {
                    setChallengeId(result.challengeId);
                    setOtp('');

                    setExpiry(
                        Date.now() +
                        retrySeconds(
                            result.expiresIn || 300
                        ) * 1000
                    );

                    setCooldown(
                        Date.now() +
                        retrySeconds(
                            result.resendAfter
                        ) * 1000
                    );

                    setNotice(LABELS.sent);
                    inputRef.current?.focus();

                } else if (
                    result?.code === 'RATE_LIMITED'
                ) {
                    setCooldown(
                        Date.now() +
                        retrySeconds(result.retryAfter) * 1000
                    );

                    setError(LABELS.limited);

                } else {
                    setError(LABELS.network);
                }
            }

        } catch {
            if (mounted.current) {
                setError(LABELS.network);
            }
        } finally {
            busyRef.current = false;

            if (mounted.current) {
                setBusy('');
            }
        }
    }

    return (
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
                <View style={styles.header}>
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={LABELS.back}
                        disabled={!!busy}
                        onPress={onBack}
                        style={styles.back}
                    >
                        <Text style={{ color: "#FFFFFF", fontSize: 28 }}>{"\u2190"}</Text>
                    </Pressable>

                    <Text style={styles.brand}>
                        CineNow
                    </Text>

                    <View style={styles.back}/>
                </View>

                <View style={styles.hero}>
                    <View style={styles.iconCircle}>
                        <Text style={{ color: RED, fontSize: 38 }}>{"\u2709"}</Text>
                    </View>

                    <Text style={styles.title}>
                        {LABELS.title}
                    </Text>

                    <Text style={styles.description}>
                        {LABELS.description}
                    </Text>

                    <Text style={styles.email}>
                        {email}
                    </Text>
                </View>

                <Pressable style={styles.otpContainer} onPress={() => inputRef.current?.focus()}>
                    <View
                        style={styles.digits}
                        pointerEvents="none"
                        accessible={false}
                    >
                        {Array.from(
                            { length: 6 },
                            (_, index) => (
                                <View
                                    key={index}
                                    style={[
                                        styles.digit,
                                        index === otp.length &&
                                        styles.activeDigit
                                    ]}
                                >
                                    <Text style={styles.digitText}>
                                        {otp[index] || '-'}
                                    </Text>
                                </View>
                            )
                        )}
                    </View>

                    <TextInput
                        ref={inputRef}
                        autoFocus={true}
                        showSoftInputOnFocus={true}
                        style={styles.otpInput}
                        value={otp}
                        onChangeText={value => {
                            setOtp(
                                value.replace(/[^0-9]/g, '')
                                    .slice(0, 6)
                            );
                            setError('');
                        }}
                        keyboardType="number-pad"
                        textContentType="oneTimeCode"
                        autoComplete={
                            Platform.OS === 'android'
                                ? 'sms-otp'
                                : 'one-time-code'
                        }
                        maxLength={6}
                        editable={!busy && !expired}
                        caretHidden={false}
                        selectionColor="transparent"
                        accessibilityLabel="OTP"
                    />
                </Pressable>

                {!!error && (
                    <Text
                        accessibilityLiveRegion="polite"
                        style={styles.error}
                    >
                        {error}
                    </Text>
                )}

                {!!notice && (
                    <Text style={styles.notice}>
                        {notice}
                    </Text>
                )}

                <Pressable
                    accessibilityRole="button"
                    disabled={
                        !!busy ||
                        otp.length !== 6 ||
                        expired ||
                        verifyBlocked
                    }
                    onPress={() => execute('verify')}
                    style={[
                        styles.primary,
                        (
                            !!busy ||
                            otp.length !== 6 ||
                            expired ||
                            verifyBlocked
                        ) && styles.disabled
                    ]}
                >
                    {busy === 'verify' ? (
                        <ActivityIndicator color="#FFFFFF"/>
                    ) : (
                        <Text style={styles.primaryText}>
                            {purpose === 'REGISTRATION'
                                ? LABELS.confirm
                                : LABELS.verify}
                        </Text>
                    )}
                </Pressable>

                <Pressable
                    accessibilityRole="button"
                    disabled={!!busy || remaining > 0}
                    onPress={() => execute('resend')}
                    style={styles.resend}
                >
                    {busy === 'resend' ? (
                        <ActivityIndicator color={RED}/>
                    ) : (
                        <Text style={[
                            styles.resendText,
                            remaining > 0 &&
                            styles.muted
                        ]}>
                            {remaining > 0
                                ? LABELS.wait +
                                    formatTime(remaining)
                                : LABELS.resend}
                        </Text>
                    )}
                </Pressable>

                <Text style={styles.expiry}>
                    {expired
                        ? LABELS.expired
                        : LABELS.expiry}
                </Text>
            </ScrollView>
        </KeyboardAvoidingView>
    );
}

const styles = StyleSheet.create({
    root: {
        flex: 1,
        backgroundColor: BG
    },
    content: {
        flexGrow: 1,
        paddingHorizontal: 24,
        paddingTop: Platform.OS === 'android' ? 48 : 64,
        paddingBottom: 40
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between'
    },
    back: {
        width: 40,
        height: 40,
        justifyContent: 'center'
    },
    brand: {
        color: RED,
        fontSize: 27,
        fontWeight: '800'
    },
    hero: {
        alignItems: 'center',
        marginTop: 40,
        marginBottom: 30
    },
    iconCircle: {
        width: 80,
        height: 80,
        borderRadius: 40,
        backgroundColor: '#291316',
        alignItems: 'center',
        justifyContent: 'center',
        marginBottom: 22
    },
    title: {
        color: '#FFFFFF',
        fontSize: 27,
        fontWeight: '700'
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
        fontSize: 15,
        fontWeight: '600',
        textAlign: 'center',
        marginTop: 12
    },
    otpContainer: {
        position: 'relative',
        height: 58
    },
    digits: {
        flexDirection: 'row',
        gap: 7
    },
    digit: {
        flex: 1,
        height: 58,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: '#393939',
        backgroundColor: '#191919',
        alignItems: 'center',
        justifyContent: 'center'
    },
    activeDigit: {
        borderColor: RED,
        borderWidth: 2
    },
    digitText: {
        color: '#FFFFFF',
        fontSize: 25,
        fontWeight: '600'
    },
    otpInput: {
        ...StyleSheet.absoluteFillObject,
        zIndex: 10,
        elevation: 1,
        width: "100%",
        height: "100%",
        color: 'transparent',
        backgroundColor: 'transparent',
        fontSize: 20
    },
    primary: {
        minHeight: 56,
        borderRadius: 12,
        backgroundColor: RED,
        alignItems: 'center',
        justifyContent: 'center',
        marginTop: 28,
        paddingHorizontal: 10
    },
    primaryText: {
        color: '#FFFFFF',
        fontSize: 16,
        fontWeight: '700'
    },
    disabled: {
        opacity: 0.45
    },
    resend: {
        minHeight: 48,
        alignItems: 'center',
        justifyContent: 'center',
        marginTop: 12
    },
    resendText: {
        color: RED,
        fontSize: 15,
        fontWeight: '600'
    },
    muted: {
        color: '#888888'
    },
    expiry: {
        color: '#888888',
        fontSize: 13,
        textAlign: 'center',
        lineHeight: 20,
        marginTop: 16
    },
    error: {
        color: '#FF6565',
        textAlign: 'center',
        marginTop: 14,
        lineHeight: 20
    },
    notice: {
        color: '#75C98A',
        textAlign: 'center',
        marginTop: 14
    }
});
