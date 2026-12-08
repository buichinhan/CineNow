import { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import Concessions from "./pages/Concessions";
import {
    concessionApi,
    concessionEnabled,
    setConcessionTestToken,
    clearConcessionTestToken
} from "./services/concessionApi";

import "./index.css";
import "./App.css";

function TestEntry() {
    const [authenticated, setAuthenticated] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const input = useRef(null);
    const lock = useRef(false);

    async function authenticate(event) {
        event.preventDefault();

        if (lock.current) return;

        lock.current = true;
        setBusy(true);
        setError("");

        try {
            const token = input.current.value.trim();
            input.current.value = "";

            setConcessionTestToken(token);

            const categories = await concessionApi.categories();

            if (!Array.isArray(categories)) {
                throw new Error("Invalid test API response.");
            }

            setAuthenticated(true);
        } catch (err) {
            clearConcessionTestToken();
            setError(err.message);
        } finally {
            lock.current = false;
            setBusy(false);
        }
    }

    if (!concessionEnabled) {
        return <p>Concession test environment is disabled.</p>;
    }

    if (!authenticated) {
        return (
            <div className="cv250-page" style={{ maxWidth: 650, margin: "40px auto" }}>
                <h2>CineNow V2.5.0 - Admin Test</h2>

                <div className="cv250-notice">
                    TEST ONLY - 127.0.0.1:3002.
                    Never enter a production token.
                </div>

                <form onSubmit={authenticate}>
                    <label htmlFor="test-token">Temporary Admin Test token</label>

                    <input
                        id="test-token"
                        ref={input}
                        type="password"
                        autoComplete="off"
                        spellCheck={false}
                        disabled={busy}
                        required
                        style={{ display: "block", width: "100%", margin: "12px 0" }}
                    />

                    <button type="submit" disabled={busy}>
                        {busy ? "Verifying..." : "Verify Test Session"}
                    </button>
                </form>

                {error && (
                    <div role="alert" className="cv250-error">
                        {error}
                    </div>
                )}
            </div>
        );
    }

    return (
        <main>
            <div className="cv250-page">
                <div className="cv250-notice">
                    ISOLATED CONCESSION TEST SESSION
                </div>
                <button type="button" onClick={() => window.location.reload()}>
                    End Test Session
                </button>
            </div>

            <Concessions />
        </main>
    );
}

createRoot(document.getElementById("root")).render(<TestEntry />);