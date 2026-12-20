import { useEffect, useState } from 'react';
import { createPoint, createShelter, reconfirmShelter } from '../api.js';
import { normalizeAreaName } from '../utils/area.js';

const ORG_CODE_STORAGE_KEY = 'blanket_run_org_code_v1';
const NEW_AREA_OPTION = '__new__';

function AreaField({ id, areas, selectedArea, customArea, onSelectChange, onCustomChange }) {
  return (
    <>
      <div className="form-group">
        <label htmlFor={id}>Area Name</label>
        <select
          id={id}
          value={selectedArea}
          onChange={(e) => onSelectChange(e.target.value)}
          required
        >
          {areas.map((area) => (
            <option key={area} value={area}>
              {area}
            </option>
          ))}
          <option value={NEW_AREA_OPTION}>Add new area...</option>
        </select>
      </div>

      {selectedArea === NEW_AREA_OPTION && (
        <div className="form-group">
          <label htmlFor={`${id}-custom`}>New Area Name</label>
          <input
            id={`${id}-custom`}
            type="text"
            minLength={2}
            maxLength={40}
            placeholder="e.g. Maple Hill"
            value={customArea}
            onChange={(e) => onCustomChange(e.target.value)}
            required
          />
        </div>
      )}
    </>
  );
}

export function OrganiserPanel({ areas, shelters = [], onCreated, onClose }) {
  const [tab, setTab] = useState('point');
  const [organiserCode, setOrganiserCode] = useState(
    () => sessionStorage.getItem(ORG_CODE_STORAGE_KEY) || ''
  );
  const [saving, setSaving] = useState(false);
  const [reconfirmingId, setReconfirmingId] = useState('');
  const [error, setError] = useState('');

  // Point fields
  const [pointName, setPointName] = useState('');
  const [pointAreaChoice, setPointAreaChoice] = useState(areas[0] || NEW_AREA_OPTION);
  const [pointNewArea, setPointNewArea] = useState('');
  const [addressHint, setAddressHint] = useState('');
  const [blanketsAvailable, setBlanketsAvailable] = useState(5);
  const [jacketsAvailable, setJacketsAvailable] = useState(2);

  // Shelter fields
  const [shelterName, setShelterName] = useState('');
  const [shelterAreaChoice, setShelterAreaChoice] = useState(areas[0] || NEW_AREA_OPTION);
  const [shelterNewArea, setShelterNewArea] = useState('');
  const [urgency, setUrgency] = useState('High');
  const [notes, setNotes] = useState('');
  const [blanketsNeeded, setBlanketsNeeded] = useState(6);
  const [jacketsNeeded, setJacketsNeeded] = useState(4);

  useEffect(() => {
    if (areas.length > 0 && !areas.includes(pointAreaChoice) && pointAreaChoice !== NEW_AREA_OPTION) {
      setPointAreaChoice(areas[0]);
    }
    if (areas.length > 0 && !areas.includes(shelterAreaChoice) && shelterAreaChoice !== NEW_AREA_OPTION) {
      setShelterAreaChoice(areas[0]);
    }
  }, [areas, pointAreaChoice, shelterAreaChoice]);

  function updateCode(value) {
    setOrganiserCode(value);
    sessionStorage.setItem(ORG_CODE_STORAGE_KEY, value);
  }

  function resolveArea(choice, customText) {
    const raw = choice === NEW_AREA_OPTION ? customText : choice;
    const normalized = normalizeAreaName(raw, areas);
    if (normalized.length < 2 || normalized.length > 40) {
      return { ok: false, message: 'Area name must be 2 to 40 characters.' };
    }
    return { ok: true, areaName: normalized };
  }

  async function handlePointSubmit(e) {
    e.preventDefault();
    setError('');
    const resolved = resolveArea(pointAreaChoice, pointNewArea);
    if (!resolved.ok) {
      setError(resolved.message);
      return;
    }

    setSaving(true);
    try {
      const res = await createPoint(
        {
          name: pointName,
          areaName: resolved.areaName,
          addressHint,
          blanketsAvailable: Number(blanketsAvailable),
          jacketsAvailable: Number(jacketsAvailable)
        },
        organiserCode
      );
      setPointName('');
      setAddressHint('');
      setPointNewArea('');
      setPointAreaChoice(res.point.areaName);
      await onCreated(`Added collection point "${res.point.name}" in ${res.point.areaName}.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleShelterSubmit(e) {
    e.preventDefault();
    setError('');
    const resolved = resolveArea(shelterAreaChoice, shelterNewArea);
    if (!resolved.ok) {
      setError(resolved.message);
      return;
    }

    setSaving(true);
    try {
      const res = await createShelter(
        {
          name: shelterName,
          areaName: resolved.areaName,
          urgency,
          notes,
          blanketsNeeded: Number(blanketsNeeded),
          jacketsNeeded: Number(jacketsNeeded)
        },
        organiserCode
      );
      setShelterName('');
      setNotes('');
      setShelterNewArea('');
      setShelterAreaChoice(res.shelter.areaName);
      await onCreated(`Added shelter request "${res.shelter.name}" in ${res.shelter.areaName}.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleReconfirm(shelter) {
    setError('');
    setReconfirmingId(shelter.shelterId);
    try {
      const res = await reconfirmShelter(shelter.shelterId, organiserCode);
      await onCreated(
        `Reconfirmed shelter need "${res.shelter.name}" (${res.shelter.areaName}).`
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setReconfirmingId('');
    }
  }

  const unverifiedCount = shelters.filter((s) => s.unverified).length;
  const sortedShelters = [...shelters].sort(
    (a, b) => Number(Boolean(b.unverified)) - Number(Boolean(a.unverified))
  );

  return (
    <section className="section-card organiser-panel" aria-label="Organiser Tools">
      <div className="entity-top">
        <div>
          <h2 className="section-title">Organiser Tools (Protected)</h2>
          <p className="section-sub">
            Add new collection point stock or shelter needs using your organiser code.
          </p>
        </div>
        <button type="button" className="btn-small" onClick={onClose}>
          Close
        </button>
      </div>

      <div className="form-group">
        <label htmlFor="organiser-code">Organiser Code</label>
        <input
          id="organiser-code"
          type="password"
          placeholder="Enter organiser passkey"
          value={organiserCode}
          onChange={(e) => updateCode(e.target.value)}
          required
        />
      </div>

      <div className="tabs">
        <button
          type="button"
          className={`pill ${tab === 'point' ? 'active' : ''}`}
          onClick={() => {
            setTab('point');
            setError('');
          }}
        >
          + Collection Point Stock
        </button>
        <button
          type="button"
          className={`pill ${tab === 'shelter' ? 'active' : ''}`}
          onClick={() => {
            setTab('shelter');
            setError('');
          }}
        >
          + Shelter Need
        </button>
        <button
          type="button"
          className={`pill ${tab === 'reconfirm' ? 'active' : ''}`}
          onClick={() => {
            setTab('reconfirm');
            setError('');
          }}
        >
          Reconfirm Need{unverifiedCount > 0 ? ` (${unverifiedCount})` : ''}
        </button>
      </div>

      {error && <div className="banner error">{error}</div>}

      {tab === 'point' && (
        <form onSubmit={handlePointSubmit} className="org-grid">
          <div className="form-group">
            <label htmlFor="org-point-name">Collection Point Name</label>
            <input
              id="org-point-name"
              type="text"
              minLength={2}
              maxLength={60}
              placeholder="e.g. Maple Street Hall"
              value={pointName}
              onChange={(e) => setPointName(e.target.value)}
              required
            />
          </div>

          <AreaField
            id="org-point-area"
            areas={areas}
            selectedArea={pointAreaChoice}
            customArea={pointNewArea}
            onSelectChange={setPointAreaChoice}
            onCustomChange={setPointNewArea}
          />

          <div className="form-group">
            <label htmlFor="org-point-hint">Drop-off Note (Optional)</label>
            <input
              id="org-point-hint"
              type="text"
              maxLength={80}
              placeholder="e.g. Side Lobby Desk"
              value={addressHint}
              onChange={(e) => setAddressHint(e.target.value)}
            />
          </div>

          <div className="org-qty-row">
            <div className="form-group">
              <label htmlFor="org-point-blankets">Blankets Available</label>
              <input
                id="org-point-blankets"
                type="number"
                min={0}
                step={1}
                value={blanketsAvailable}
                onChange={(e) => setBlanketsAvailable(e.target.value)}
                required
              />
            </div>
            <div className="form-group">
              <label htmlFor="org-point-jackets">Jackets Available</label>
              <input
                id="org-point-jackets"
                type="number"
                min={0}
                step={1}
                value={jacketsAvailable}
                onChange={(e) => setJacketsAvailable(e.target.value)}
                required
              />
            </div>
          </div>

          <button type="submit" className="btn-primary" disabled={saving || !organiserCode.trim()}>
            {saving ? 'Saving Stock...' : 'Add Collection Point Stock'}
          </button>
        </form>
      )}

      {tab === 'shelter' && (
        <form onSubmit={handleShelterSubmit} className="org-grid">
          <div className="form-group">
            <label htmlFor="org-shelter-name">Shelter Name</label>
            <input
              id="org-shelter-name"
              type="text"
              minLength={2}
              maxLength={60}
              placeholder="e.g. Cedar Warmth Refuge"
              value={shelterName}
              onChange={(e) => setShelterName(e.target.value)}
              required
            />
          </div>

          <AreaField
            id="org-shelter-area"
            areas={areas}
            selectedArea={shelterAreaChoice}
            customArea={shelterNewArea}
            onSelectChange={setShelterAreaChoice}
            onCustomChange={setShelterNewArea}
          />

          <div className="org-qty-row">
            <div className="form-group">
              <label htmlFor="org-shelter-urgency">Urgency</label>
              <select
                id="org-shelter-urgency"
                value={urgency}
                onChange={(e) => setUrgency(e.target.value)}
              >
                <option value="High">High</option>
                <option value="Medium">Medium</option>
                <option value="Low">Low</option>
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="org-shelter-notes">Notes (Optional)</label>
              <input
                id="org-shelter-notes"
                type="text"
                maxLength={120}
                placeholder="e.g. Overnight coats needed"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
          </div>

          <div className="org-qty-row">
            <div className="form-group">
              <label htmlFor="org-shelter-blankets">Blankets Needed</label>
              <input
                id="org-shelter-blankets"
                type="number"
                min={0}
                step={1}
                value={blanketsNeeded}
                onChange={(e) => setBlanketsNeeded(e.target.value)}
                required
              />
            </div>
            <div className="form-group">
              <label htmlFor="org-shelter-jackets">Jackets Needed</label>
              <input
                id="org-shelter-jackets"
                type="number"
                min={0}
                step={1}
                value={jacketsNeeded}
                onChange={(e) => setJacketsNeeded(e.target.value)}
                required
              />
            </div>
          </div>

          <button type="submit" className="btn-primary" disabled={saving || !organiserCode.trim()}>
            {saving ? 'Saving Request...' : 'Add Shelter Need'}
          </button>
        </form>
      )}

      {tab === 'reconfirm' && (
        <div className="item-list">
          {sortedShelters.length === 0 ? (
            <div className="empty-state">No shelters on the board yet.</div>
          ) : (
            sortedShelters.map((s) => (
              <div key={s.shelterId} className="reconfirm-row">
                <div>
                  <div className="entity-name">
                    {s.name} <span className="area-tag">{s.areaName}</span>
                  </div>
                  <div className="hint-text">
                    {s.unverified
                      ? 'Unverified (>24h since last confirmation)'
                      : `Verified · last confirmed ${new Date(
                          s.lastConfirmedAt || s.updatedAt
                        ).toLocaleString()}`}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn-small"
                  disabled={reconfirmingId === s.shelterId || !organiserCode.trim()}
                  onClick={() => handleReconfirm(s)}
                >
                  {reconfirmingId === s.shelterId ? 'Reconfirming...' : 'Reconfirm need'}
                </button>
              </div>
            ))
          )}
        </div>
      )}
    </section>
  );
}
