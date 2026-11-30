import { useEffect, useMemo, useRef, useState } from "react";

import {
  ArrowLeft,
  Armchair,
  Crown,
  Heart,
  Lock,
  Unlock,
  Plus,
  Rows3,
  Trash2,
  Undo2,
  Save,
  RefreshCw,
  AlertCircle
} from "lucide-react";

import {
  getPrimaryRoomSeats,
  savePrimaryRoomSeats
} from "../services/api";

import "./CinemaSeatEditor.css";

const TYPES = ["NORMAL", "VIP", "COUPLE"];
const STATUSES = ["ACTIVE", "INACTIVE", "MAINTENANCE"];

function rowNumber(row) {
  return [...row].reduce(
    (total, char) => total * 26 + char.charCodeAt(0) - 64,
    0
  );
}

function rowName(number) {
  let result = "";

  while (number > 0) {
    number--;
    result = String.fromCharCode(65 + number % 26) + result;
    number = Math.floor(number / 26);
  }

  return result;
}

function sortSeats(seats) {
  return [...seats].sort(
    (a, b) =>
      rowNumber(a.row) - rowNumber(b.row) ||
      a.column - b.column
  );
}

function payload(seats) {
  return sortSeats(seats).map(seat => ({
    ...(seat._id ? { _id: seat._id } : {}),
    code: seat.code,
    row: seat.row,
    column: seat.column,
    type: seat.type,
    status: seat.status,
    priceModifier: seat.priceModifier
  }));
}

function validateLayout(seats) {
  if (!Array.isArray(seats) || seats.length > 1000) {
    throw new Error("Số lượng ghế vượt giới hạn.");
  }

  const codes = new Set();
  const positions = new Set();
  const ids = new Set();
  let capacity = 0;

  for (const seat of seats) {
    if (
      typeof seat.code !== "string" ||
      !/^[A-Z0-9][A-Z0-9_-]{0,31}$/.test(seat.code) ||
      typeof seat.row !== "string" ||
      !/^[A-Z]{1,3}$/.test(seat.row) ||
      !Number.isSafeInteger(seat.column) ||
      seat.column < 1 ||
      !TYPES.includes(seat.type) ||
      !STATUSES.includes(seat.status) ||
      !Number.isSafeInteger(seat.priceModifier) ||
      seat.priceModifier < 0 ||
      seat.priceModifier > 10000000
    ) {
      throw new Error("Thông tin ghế không hợp lệ.");
    }

    if (seat._id !== undefined) {
      if (
        typeof seat._id !== "string" ||
        !/^[a-f0-9]{24}$/i.test(seat._id) ||
        ids.has(seat._id.toLowerCase())
      ) {
        throw new Error("ID ghế không hợp lệ hoặc bị trùng.");
      }

      ids.add(seat._id.toLowerCase());
    }

    if (codes.has(seat.code)) {
      throw new Error(`Trùng mã ghế ${seat.code}.`);
    }

    codes.add(seat.code);

    const span = seat.type === "COUPLE" ? 2 : 1;

    if (seat.column + span - 1 > 1000) {
      throw new Error("Ghế vượt giới hạn vị trí.");
    }

    for (let offset = 0; offset < span; offset++) {
      const position = `${seat.row}:${seat.column + offset}`;

      if (positions.has(position)) {
        throw new Error(
          `Ghế ${seat.code} chồng lên vị trí khác.`
        );
      }

      positions.add(position);
    }

    capacity += span;
  }

  if (capacity > 1000) {
    throw new Error("Sức chứa tối đa là 1000 chỗ.");
  }

  return capacity;
}

function makeSeat(row, column) {
  return {
    code: `${row}${column}`,
    row,
    column,
    type: "NORMAL",
    status: "ACTIVE",
    priceModifier: 0
  };
}

export default function CinemaSeatEditor({
  roomId,
  onBack,
  onSaved
}) {
  const [room, setRoom] = useState(null);
  const [layoutPermission, setLayoutPermission] = useState(null);
  const [seats, setSeats] = useState([]);
  const [baseline, setBaseline] = useState("[]");
  const [selected, setSelected] = useState([]);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const [requiresReload, setRequiresReload] = useState(false);

  const [inputRow, setInputRow] = useState("A");
  const [inputColumn, setInputColumn] = useState("1");
  const [inputCount, setInputCount] = useState("8");

  const savingRef = useRef(false);

  const dirty =
    JSON.stringify(payload(seats)) !== baseline;

  const emptyLayout = seats.length === 0;

  const editable =
    Boolean(room) &&
    room._id === roomId &&
    layoutPermission?.editable === true &&
    ["DRAFT", "INACTIVE", "MAINTENANCE"].includes(room.status) &&
    !loading &&
    !saving &&
    !requiresReload;

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    const timeout = setTimeout(
      () => controller.abort(),
      15000
    );

    setLoading(true);
    setError("");
    setLayoutPermission(null);
    setRequiresReload(true);

    getPrimaryRoomSeats(roomId, {
      signal: controller.signal
    })
      .then(result => {
        if (!active) return;

        const data = payload(result.data);

        validateLayout(data);

        setRoom(result.room);
        setLayoutPermission(result.layoutPermission);
        setSeats(data);
        setBaseline(JSON.stringify(data));
        setSelected([]);
        setHistory([]);
        setRequiresReload(false);
      })
      .catch(err => {
        if (!active) return;

        setError(
          err.name === "AbortError"
            ? "Tải sơ đồ quá thời gian."
            : err.message || "Không thể tải sơ đồ ghế."
        );
      })
      .finally(() => {
        clearTimeout(timeout);
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [roomId, refreshKey]);

  useEffect(() => {
    if (!dirty && !saving) return;

    function warn(event) {
      event.preventDefault();
      event.returnValue = "";
    }

    window.addEventListener("beforeunload", warn);

    return () =>
      window.removeEventListener("beforeunload", warn);
  }, [dirty, saving]);

  const stats = useMemo(() => {
    const result = {
      normal: 0,
      vip: 0,
      couple: 0,
      locked: 0,
      capacity: 0,
      available: 0
    };

    for (const seat of seats) {
      const span = seat.type === "COUPLE" ? 2 : 1;

      result.capacity += span;

      if (seat.type === "NORMAL") result.normal++;
      if (seat.type === "VIP") result.vip++;
      if (seat.type === "COUPLE") result.couple++;

      if (seat.status === "ACTIVE") {
        result.available += span;
      } else {
        result.locked++;
      }
    }

    return result;
  }, [seats]);

  const rows = useMemo(() => {
    const grouped = new Map();

    for (const seat of sortSeats(seats)) {
      if (!grouped.has(seat.row)) {
        grouped.set(seat.row, []);
      }

      grouped.get(seat.row).push(seat);
    }

    return [...grouped.entries()];
  }, [seats]);

  const maxColumn = Math.max(
    1,
    ...seats.map(
      seat => seat.column + (seat.type === "COUPLE" ? 1 : 0)
    )
  );

  function commit(next) {
    if (!editable || savingRef.current) return;

    try {
      validateLayout(next);

      const sorted = sortSeats(next);

      if (
        JSON.stringify(payload(sorted)) ===
        JSON.stringify(payload(seats))
      ) {
        return;
      }

      setHistory(old => [...old.slice(-29), seats]);
      setSeats(sorted);
      setSelected([]);
      setError("");
      setSuccess("");
    } catch (err) {
      setError(err.message);
    }
  }

  function toggleSeat(code) {
    if (!editable) return;

    setSelected(old =>
      old.includes(code)
        ? old.filter(item => item !== code)
        : [...old, code]
    );
  }

  function selectRow(rowSeats) {
    if (!editable) return;

    const codes = rowSeats.map(seat => seat.code);

    setSelected(old =>
      codes.every(code => old.includes(code))
        ? old.filter(code => !codes.includes(code))
        : [...new Set([...old, ...codes])]
    );
  }

  function changeType(type) {
    if (!selected.length) return;

    if (type === "COUPLE") {
      if (selected.length !== 2) {
        setError("Chọn đúng hai ghế liền nhau để tạo ghế đôi.");
        return;
      }

      const pair = sortSeats(
        seats.filter(seat => selected.includes(seat.code))
      );

      const [left, right] = pair;

      if (
        !left ||
        !right ||
        left.row !== right.row ||
        right.column !== left.column + 1 ||
        left.type === "COUPLE" ||
        right.type === "COUPLE" ||
        left.status !== "ACTIVE" ||
        right.status !== "ACTIVE"
      ) {
        setError("Hai ghế phải đang mở và nằm liền nhau cùng hàng.");
        return;
      }

      if (!window.confirm(
        `Gộp ${left.code} và ${right.code} thành ghế đôi?`
      )) {
        return;
      }

      commit(
        seats
          .filter(seat => seat.code !== right.code)
          .map(seat =>
            seat.code === left.code
              ? { ...seat, type: "COUPLE" }
              : seat
          )
      );

      return;
    }

    commit(
      seats.map(seat =>
        selected.includes(seat.code)
          ? { ...seat, type }
          : seat
      )
    );
  }

  function changeStatus(status) {
    commit(
      seats.map(seat =>
        selected.includes(seat.code)
          ? { ...seat, status }
          : seat
      )
    );
  }

  function addSeats(single) {
    const row = inputRow.trim().toUpperCase();
    const column = Number(inputColumn);
    const count = single ? 1 : Number(inputCount);

    if (
      !/^[A-Z]{1,3}$/.test(row) ||
      !Number.isSafeInteger(column) ||
      column < 1 ||
      !Number.isSafeInteger(count) ||
      count < 1 ||
      count > 100 ||
      column + count - 1 > 1000
    ) {
      setError("Hàng, vị trí hoặc số lượng ghế không hợp lệ.");
      return;
    }

    commit([
      ...seats,
      ...Array.from(
        { length: count },
        (_, index) => makeSeat(row, column + index)
      )
    ]);
  }

  function nextRow() {
    const next = Math.max(
      0,
      ...seats.map(seat => rowNumber(seat.row))
    ) + 1;

    if (next > 18278) {
      setError("Đã đạt giới hạn tên hàng.");
      return;
    }

    setInputRow(rowName(next));
    setInputColumn("1");
  }

  function deleteSelected() {
    if (!selected.length) return;

    if (!window.confirm(
      `Xóa ${selected.length} ghế đang chọn khỏi sơ đồ?`
    )) {
      return;
    }

    commit(
      seats.filter(seat => !selected.includes(seat.code))
    );
  }

  function undo() {
    if (!editable || !history.length) return;

    setSeats(history[history.length - 1]);
    setHistory(old => old.slice(0, -1));
    setSelected([]);
    setError("");
    setSuccess("");
  }

  function reload() {
    if (savingRef.current) return;

    if (
      dirty &&
      !window.confirm("Bỏ thay đổi chưa lưu và tải lại?")
    ) {
      return;
    }

    setSuccess("");
    setLayoutPermission(null);
    setRequiresReload(true);
    setRefreshKey(value => value + 1);
  }

  function goBack() {
    if (savingRef.current) return;

    if (
      dirty &&
      !window.confirm("Bạn có thay đổi chưa lưu. Vẫn quay lại?")
    ) {
      return;
    }

    onBack();
  }

  async function save() {
    if (!editable || !dirty || savingRef.current) return;

    if (emptyLayout) {
      setError("Sơ đồ phòng phải có ít nhất một ghế.");
      return;
    }

    try {
      validateLayout(seats);
    } catch (err) {
      setError(err.message);
      return;
    }

    if (!window.confirm(
      `Lưu sơ đồ ${stats.capacity} chỗ ngồi cho ${room.name}?`
    )) {
      return;
    }

    savingRef.current = true;
    setSaving(true);
    setError("");
    setSuccess("");

    try {
      await savePrimaryRoomSeats(
        roomId,
        payload(seats),
        room.version
      );

      setBaseline(JSON.stringify(payload(seats)));
      setRequiresReload(true);
      setSuccess("Đã lưu sơ đồ ghế thành công.");
      setRefreshKey(value => value + 1);

      onSaved?.();
    } catch (err) {
      setError(
        `${err.message || "Không thể lưu sơ đồ."} Hãy tải lại trước khi thử lưu tiếp.`
      );

      setLayoutPermission(null);
      setRequiresReload(true);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <section className="cse-page">
      <header className="cse-header">
        <div>
          <button
            className="cr-button"
            onClick={goBack}
            disabled={saving}
          >
            <ArrowLeft size={17} />
            Quay lại
          </button>

          <h2>Sơ đồ ghế</h2>

          <p className="cr-muted">
            {room ? `${room.name} · ${room.code}` : "Đang tải phòng"}
          </p>
        </div>

        <div className="cr-actions">
          {dirty && (
            <span className="cr-yellow">Chưa lưu</span>
          )}

          <button
            className="cr-button"
            onClick={reload}
            disabled={saving || loading}
          >
            <RefreshCw size={17} />
            Tải lại
          </button>

          <button
            className="cr-button cr-primary"
            onClick={save}
            disabled={!editable || !dirty || emptyLayout}
          >
            <Save size={17} />
            {saving ? "Đang lưu..." : "Lưu sơ đồ"}
          </button>
        </div>
      </header>

      {error && (
        <div className="cr-error" role="alert">
          <AlertCircle size={18} />
          {error}
        </div>
      )}

      {success && (
        <div className="cr-success" role="status">
          {success}
        </div>
      )}

      {loading ? (
        <div className="cr-empty">Đang tải sơ đồ ghế...</div>
      ) : room ? (
        <>
          {layoutPermission?.editable !== true && (
            <div className="cr-form-note" role="status">
              <Lock size={16} />
              {" "}
              {layoutPermission?.message ||
                "Chưa xác nhận được quyền chỉnh sửa. Chỉ được xem sơ đồ ghế."}
            </div>
          )}

          {requiresReload && layoutPermission?.editable === true && (
            <div className="cr-form-note" role="status">
              Cần tải lại sơ đồ để xác nhận quyền chỉnh sửa.
            </div>
          )}

          {editable && emptyLayout && (
            <div className="cr-form-note" role="status">
              <AlertCircle size={16} />
              {" "}
              Sơ đồ phòng phải có ít nhất một ghế mới được lưu.
              Hãy thêm ghế hoặc hoàn tác thao tác xóa.
            </div>
          )}

          <div className="cse-stats">
            {[
              ["Sức chứa", stats.capacity],
              ["Ghế thường", stats.normal],
              ["Ghế VIP", stats.vip],
              ["Ghế đôi", stats.couple],
              ["Ghế đã khóa", stats.locked],
              ["Chỗ hoạt động", stats.available]
            ].map(([label, value]) => (
              <div className="cse-stat" key={label}>
                <span>{label}</span>
                <strong>{value}</strong>
              </div>
            ))}
          </div>

          <div className="cse-workspace">
            <div className="cse-layout">
              <div className="cse-screen">
                <div />
                MÀN HÌNH CHIẾU
              </div>

              <div className="cse-scroll">
                {!rows.length ? (
                  <div className="cr-empty">
                    Phòng chưa có ghế. Hãy thêm ghế hoặc thêm hàng.
                  </div>
                ) : (
                  <div className="cse-seat-map">
                    {rows.map(([row, rowSeats]) => (
                      <div className="cse-row" key={row}>
                        <button
                          className="cse-row-label"
                          onClick={() => selectRow(rowSeats)}
                          disabled={!editable}
                          title={`Chọn hàng ${row}`}
                        >
                          {row}
                        </button>

                        <div
                          className="cse-row-grid"
                          style={{
                            gridTemplateColumns:
                              `repeat(${maxColumn}, 42px)`
                          }}
                        >
                          {rowSeats.map(seat => (
                            <button
                              key={seat.code}
                              className={[
                                "cse-seat",
                                `cse-${seat.type.toLowerCase()}`,
                                seat.status !== "ACTIVE"
                                  ? "cse-locked"
                                  : "",
                                selected.includes(seat.code)
                                  ? "cse-selected"
                                  : ""
                              ].join(" ")}
                              style={{
                                gridColumn:
                                  `${seat.column} / span ${
                                    seat.type === "COUPLE" ? 2 : 1
                                  }`
                              }}
                              disabled={!editable}
                              aria-pressed={selected.includes(seat.code)}
                              onClick={() => toggleSeat(seat.code)}
                              title={`${seat.code} · ${seat.type} · ${seat.status}`}
                            >
                              {seat.status !== "ACTIVE" ? (
                                <Lock size={13} />
                              ) : seat.type === "COUPLE" ? (
                                <Heart size={13} />
                              ) : (
                                <Armchair size={13} />
                              )}

                              <span>{seat.code}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="cse-legend">
                <span><i className="cse-normal" />Thường</span>
                <span><i className="cse-vip" />VIP</span>
                <span><i className="cse-couple" />Ghế đôi</span>
                <span><i className="cse-locked" />Đã khóa</span>
                <span><i className="cse-selected" />Đang chọn</span>
              </div>
            </div>

            <aside className="cse-tools">
              <h3>Công cụ sơ đồ</h3>

              <div className="cse-add-fields">
                <label>
                  Hàng
                  <input
                    value={inputRow}
                    maxLength={3}
                    onChange={event =>
                      setInputRow(event.target.value.toUpperCase())
                    }
                    disabled={!editable}
                  />
                </label>

                <label>
                  Cột bắt đầu
                  <input
                    type="number"
                    min="1"
                    max="1000"
                    value={inputColumn}
                    onChange={event => setInputColumn(event.target.value)}
                    disabled={!editable}
                  />
                </label>

                <label>
                  Số ghế
                  <input
                    type="number"
                    min="1"
                    max="100"
                    value={inputCount}
                    onChange={event => setInputCount(event.target.value)}
                    disabled={!editable}
                  />
                </label>
              </div>

              <button
                className="cr-button"
                disabled={!editable}
                onClick={nextRow}
              >
                <Rows3 size={17} />
                Chọn hàng mới
              </button>

              <div className="cse-tool-grid">
                <button
                  className="cr-button"
                  disabled={!editable}
                  onClick={() => addSeats(true)}
                >
                  <Plus size={17} />
                  Thêm ghế
                </button>

                <button
                  className="cr-button"
                  disabled={!editable}
                  onClick={() => addSeats(false)}
                >
                  <Rows3 size={17} />
                  Thêm hàng
                </button>
              </div>

              <div className="cse-selection">
                Đã chọn {selected.length} ghế

                <button
                  className="cr-button"
                  disabled={!editable || !selected.length}
                  onClick={() => setSelected([])}
                >
                  Bỏ chọn
                </button>
              </div>

              <div className="cse-tool-grid">
                {[
                  ["Ghế thường", Armchair, () => changeType("NORMAL")],
                  ["Ghế VIP", Crown, () => changeType("VIP")],
                  ["Ghế đôi", Heart, () => changeType("COUPLE")],
                  ["Khóa ghế", Lock, () => changeStatus("INACTIVE")],
                  ["Mở khóa", Unlock, () => changeStatus("ACTIVE")],
                  ["Xóa ghế", Trash2, deleteSelected]
                ].map(([label, Icon, action]) => (
                  <button
                    className="cr-button"
                    key={label}
                    disabled={!editable || !selected.length}
                    onClick={action}
                  >
                    <Icon size={18} />
                    {label}
                  </button>
                ))}
              </div>

              <button
                className="cr-button"
                disabled={!editable || !history.length}
                onClick={undo}
              >
                <Undo2 size={17} />
                Hoàn tác
              </button>

              <p className="cr-muted">
                Chọn hai ghế thường hoặc VIP liền nhau để tạo ghế đôi.
                Vị trí trống được sử dụng làm lối đi.
              </p>
            </aside>
          </div>
        </>
      ) : null}
    </section>
  );
}