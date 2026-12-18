import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest, UnauthorizedError } from './api.js';

const PASSCODE_KEY = 'daywell-passcode';
const TABS = [
  { id: 'today', label: 'Today', mark: '01' },
  { id: 'weigh-ins', label: 'Weigh-ins', mark: '02' },
  { id: 'analysis', label: 'Analysis', mark: '03' },
  { id: 'profile', label: 'Profile', mark: '04' },
];

const nowForInput = () => {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);
};

const toInputDateTime = (value) => {
  if (!value) return nowForInput();
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);
};

const fromInputDateTime = (value) => new Date(value).toISOString();

function localDateString(value = new Date()) {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function shiftDate(value, amount) {
  const [year, month, day] = value.split('-').map(Number);
  const shifted = new Date(year, month - 1, day + amount);
  return localDateString(shifted);
}

function dayLabel(value, today) {
  if (value === today) return 'Today';
  if (value === shiftDate(today, -1)) return 'Yesterday';
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
    .format(new Date(`${value}T12:00:00`));
}

async function compressPhoto(file) {
  const sourceUrl = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = sourceUrl;
    await image.decode();
    const ratio = Math.min(1, 1024 / image.width);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * ratio));
    canvas.height = Math.max(1, Math.round(image.height * ratio));
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) => {
      canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Could not compress this photo.')), 'image/jpeg', 0.82);
    });
  } finally {
    URL.revokeObjectURL(sourceUrl);
  }
}

const scaled = (value, factor, integer = false) => {
  const result = Number(value || 0) * factor;
  return integer ? Math.round(result) : Math.round(result * 100) / 100;
};

function formatDate(value) {
  if (!value) return '';
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const date = new Date(dateOnly ? `${value}T12:00:00` : value);
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }).format(date);
}

function formatDateTime(value) {
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(value));
}

function getSavedMealPayload(form) {
  return {
    name: form.name.trim(),
    calories: Number(form.calories),
    protein_g: Number(form.protein_g || 0),
    carbs_g: Number(form.carbs_g ?? form.carbohydrates_g ?? 0),
    fat_g: Number(form.fat_g || 0),
    fibre_g: Number(form.fibre_g || 0),
    items_json: form.items_json ?? null,
    health_score: form.health_score ?? null,
    health_note: form.health_note ?? null,
  };
}

function getWeighInPayload(form) {
  return {
    weight_kg: Number(form.weight_kg),
    measured_at: fromInputDateTime(form.measured_at),
  };
}

function UnlockScreen({ onUnlock, message, busy }) {
  const [value, setValue] = useState('');
  return (
    <main className="unlock-screen">
      <div className="unlock-card">
        <div className="brand-mark" aria-hidden="true">D</div>
        <p className="eyebrow">YOUR DAILY PRACTICE</p>
        <h1>Welcome to Daywell.</h1>
        <p className="muted-copy">A little clarity, one day at a time.</p>
        <form
          className="stack-form unlock-form"
          onSubmit={(event) => {
            event.preventDefault();
            onUnlock(value);
          }}
        >
          <label>
            App passcode
            <input
              autoFocus
              autoComplete="current-password"
              type="password"
              value={value}
              onChange={(event) => setValue(event.target.value)}
              required
            />
          </label>
          {message && <p className="form-error" role="alert">{message}</p>}
          <button className="button button-primary button-wide" disabled={busy}>
            {busy ? 'Unlocking…' : 'Unlock'}
          </button>
        </form>
      </div>
      <p className="unlock-footnote">Your passcode stays in this browser.</p>
    </main>
  );
}

function NumberField({ label, name, value, onChange, min = '0', max, step = '1', suffix, required = true }) {
  return (
    <label>
      {label}
      <span className="input-with-suffix">
        <input
          name={name}
          type="number"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          required={required}
        />
        {suffix && <span>{suffix}</span>}
      </span>
    </label>
  );
}

function SavedMealForm({ initial, busy, onSave, onCancel }) {
  const [values, setValues] = useState(() => ({
    name: initial?.name ?? '',
    calories: initial?.calories ?? '',
    protein_g: initial?.protein_g ?? 0,
    carbs_g: initial?.carbs_g ?? 0,
    fat_g: initial?.fat_g ?? 0,
    fibre_g: initial?.fibre_g ?? 0,
    items_json: initial?.items_json ?? null,
    health_score: initial?.health_score ?? null,
    health_note: initial?.health_note ?? null,
  }));
  const update = (name) => (value) => setValues((current) => ({ ...current, [name]: value }));

  return (
    <form
      className="stack-form editor-form"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(getSavedMealPayload(values));
      }}
    >
      <label>
        Template name
        <input
          autoFocus
          maxLength="200"
          value={values.name}
          onChange={(event) => update('name')(event.target.value)}
          placeholder="e.g. weekday breakfast"
          required
        />
      </label>
      <div className="form-grid form-grid-two">
        <NumberField label="Calories" name="calories" value={values.calories} onChange={update('calories')} suffix="kcal" />
        <span className="template-note">Values are saved per serving.</span>
      </div>
      <p className="field-caption">Macros · grams</p>
      <div className="form-grid form-grid-four">
        <NumberField label="Protein" name="protein_g" value={values.protein_g} onChange={update('protein_g')} step="0.1" suffix="g" />
        <NumberField label="Carbs" name="carbs_g" value={values.carbs_g} onChange={update('carbs_g')} step="0.1" suffix="g" />
        <NumberField label="Fat" name="fat_g" value={values.fat_g} onChange={update('fat_g')} step="0.1" suffix="g" />
        <NumberField label="Fibre" name="fibre_g" value={values.fibre_g} onChange={update('fibre_g')} step="0.1" suffix="g" />
      </div>
      <div className="form-actions">
        <button className="button button-primary" disabled={busy}>{busy ? 'Saving…' : initial ? 'Save changes' : 'Save template'}</button>
        <button className="button button-quiet" type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

function WeighInForm({ initial, busy, onSave, onCancel, compact = false }) {
  const [weight, setWeight] = useState(initial?.weight_kg ?? '');
  const [measuredAt, setMeasuredAt] = useState(toInputDateTime(initial?.measured_at));
  return (
    <form
      className={`weigh-form${compact ? ' weigh-form-compact' : ''}`}
      onSubmit={(event) => {
        event.preventDefault();
        onSave(getWeighInPayload({ weight_kg: weight, measured_at: measuredAt }));
      }}
    >
      <label>
        Weight
        <span className="input-with-suffix">
          <input type="number" min="0.1" max="1000" step="0.01" value={weight} onChange={(event) => setWeight(event.target.value)} placeholder="68.5" required autoFocus={Boolean(initial)} />
          <span>kg</span>
        </span>
      </label>
      <label>
        Date and time
        <input type="datetime-local" value={measuredAt} onChange={(event) => setMeasuredAt(event.target.value)} required />
      </label>
      <div className="form-actions">
        <button className="button button-primary" disabled={busy}>{busy ? 'Saving…' : initial ? 'Save changes' : 'Log weight'}</button>
        {onCancel && <button className="button button-quiet" type="button" onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  );
}

function TodayView({
  today,
  selectedDate,
  currentDate,
  onSelectedDateChange,
  weighIns,
  savedMeals,
  busy,
  onMealDelete,
  onWeighInSave,
  onAnalyzePhoto,
  onLogAnalyzedMeal,
  onSaveAnalyzedTemplate,
  onSaveTemplate,
  onSavedMealSave,
  onSavedMealDelete,
  onLogSavedMeal,
}) {
  const dateInputRef = useRef(null);
  const [aiFlowMode, setAiFlowMode] = useState('photo');
  const [editingSavedMeal, setEditingSavedMeal] = useState(null);
  const [showWeightForm, setShowWeightForm] = useState(false);
  const goal = today?.current_calorie_goal;
  const eaten = today?.totals?.calories ?? 0;
  const remaining = goal == null ? null : goal - eaten;
  const latestWeight = weighIns[0];

  return (
    <>
      <div className="day-navigation" aria-label="Choose meal day">
        <button className="day-nav-arrow" aria-label="Previous day" onClick={() => onSelectedDateChange(shiftDate(selectedDate, -1))}>‹</button>
        <button className="day-nav-label" onClick={() => {
          if (dateInputRef.current?.showPicker) dateInputRef.current.showPicker();
          else dateInputRef.current?.focus();
        }}>{dayLabel(selectedDate, currentDate)}</button>
        <button className="day-nav-arrow" aria-label="Next day" disabled={selectedDate >= currentDate} onClick={() => onSelectedDateChange(shiftDate(selectedDate, 1))}>›</button>
        <input ref={dateInputRef} className="day-date-input" type="date" aria-label="Choose date" value={selectedDate} max={currentDate} onChange={(event) => event.target.value && onSelectedDateChange(event.target.value)} />
      </div>
      {selectedDate < currentDate && <div className="previous-day-hint">
        <span>Logging to {dayLabel(selectedDate, currentDate)}</span>
        <button className="text-button" onClick={() => onSelectedDateChange(currentDate)}>Jump back to Today</button>
      </div>}
      <section className="day-intro">
        <div>
          <p className="eyebrow">A FRESH START, EVERY DAY</p>
          <h1>{formatDate(today?.date) || 'Today'}</h1>
        </div>
        <div className="date-chip"><span className="pulse-dot" /> On track, your way</div>
      </section>

      <section className="summary-grid" aria-label="Today's nutrition summary">
        <article className="card calorie-card">
          <div className="card-topline">
            <span className="eyebrow">CALORIES LEFT</span>
            <span className="tiny-mark">{dayLabel(selectedDate, currentDate).toUpperCase()}</span>
          </div>
          <div className="calorie-number">
            {remaining == null ? '—' : Math.max(remaining, 0).toLocaleString()}
            {remaining != null && <span> kcal</span>}
          </div>
          <p className="calorie-caption">
            {goal == null
              ? 'Set a daily goal in your profile to see what remains.'
              : remaining < 0
                ? `${Math.abs(remaining).toLocaleString()} kcal over your ${goal.toLocaleString()} kcal goal`
                : `${eaten.toLocaleString()} of ${goal.toLocaleString()} kcal logged`}
          </p>
          <div className="calorie-track"><span style={{ width: `${goal ? Math.min((eaten / goal) * 100, 100) : 0}%` }} /></div>
        </article>

        <article className="card macro-card">
          <div className="card-topline">
            <span className="eyebrow">MACROS SO FAR</span>
            <span className="tiny-mark">GRAMS</span>
          </div>
          <div className="macro-list">
            <MacroLine label="Protein" value={today?.totals?.protein_g ?? 0} color="protein" />
            <MacroLine label="Carbs" value={today?.totals?.carbohydrates_g ?? 0} color="carbs" />
            <MacroLine label="Fat" value={today?.totals?.fat_g ?? 0} color="fat" />
            <MacroLine label="Fibre" value={today?.totals?.fibre_g ?? 0} color="fibre" />
          </div>
          <div className="daily-health-score">
            <span>Daily Health Score</span>
            <strong>{today?.daily_health_score == null ? '—' : `${today.daily_health_score}/100`}</strong>
          </div>
        </article>
      </section>

      <section className="section-block meals-section">
        <div className="section-heading">
          <div><h2>Meals <span className="count-pill">{today?.meals?.length ?? 0}</span></h2></div>
        </div>

      <PhotoMealFlow
        mode={aiFlowMode}
        onModeChange={setAiFlowMode}
        busy={busy}
        onAnalyze={onAnalyzePhoto}
        onLog={onLogAnalyzedMeal}
        onSaveTemplate={onSaveAnalyzedTemplate}
      />

        <div className="meal-list">
          {today?.meals?.length ? today.meals.map((meal) => (
            <article className="card meal-row" key={meal.id}>
              <div className="meal-icon" aria-hidden="true">{meal.name.trim().slice(0, 1).toUpperCase()}</div>
              <div className="meal-main">
                <div className="meal-title-line">
                  <h3>{meal.name}</h3>
                  <span className="meal-calories">{meal.calories.toLocaleString()} <small>kcal</small></span>
                </div>
                <p className="meal-meta">
                  {new Date(meal.eaten_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                  <span>·</span> P {Number(meal.protein_g).toFixed(0)}g
                  <span>·</span> C {Number(meal.carbohydrates_g).toFixed(0)}g
                  <span>·</span> F {Number(meal.fat_g).toFixed(0)}g
                  <span>·</span> Fi {Number(meal.fibre_g ?? 0).toFixed(0)}g
                </p>
                {meal.health_score != null && <HealthBadge score={meal.health_score} note={meal.health_note} />}
                <div className="row-actions">
                  <button className="text-button text-button-danger" onClick={() => onMealDelete(meal.id)}>Delete</button>
                  <button className="text-button" onClick={() => onSaveTemplate(getSavedMealPayload(meal))}>Save as template</button>
                </div>
              </div>
            </article>
          )) : (
            <div className="empty-state">
              <span className="empty-sun" aria-hidden="true">✳</span>
              <p>Your first meal is a good place to begin.</p>
            </div>
          )}
        </div>
      </section>

      <section className="section-block saved-meals-section">
        <div className="section-heading">
          <h2>Saved meals <span className="count-pill">{savedMeals.length}</span></h2>
        </div>
        {editingSavedMeal && (
          <article className="card form-card saved-meal-editor">
            <div className="form-card-heading"><p className="eyebrow">EDIT SAVED MEAL</p><h3>Update this template.</h3></div>
            <SavedMealForm
              key={editingSavedMeal.id}
              initial={editingSavedMeal}
              busy={busy}
              onSave={async (payload) => {
                const saved = await onSavedMealSave(payload, editingSavedMeal.id);
                if (saved) setEditingSavedMeal(null);
              }}
              onCancel={() => setEditingSavedMeal(null)}
            />
          </article>
        )}
        <div className="saved-meal-list">
          {savedMeals.map((savedMeal) => (
            <SavedMealRow
              key={savedMeal.id}
              savedMeal={savedMeal}
              busy={busy}
              onLog={onLogSavedMeal}
              onEdit={() => setEditingSavedMeal(savedMeal)}
              onDelete={() => onSavedMealDelete(savedMeal.id)}
            />
          ))}
          {!savedMeals.length && <div className="saved-empty-state">Save any meal from the review screen above for one-tap logging.</div>}
        </div>
      </section>

      <section className="section-block weight-quick-section">
        <div className="section-heading">
          <div>
            <p className="eyebrow">A MOMENT TO CHECK IN</p>
            <h2>Weight</h2>
          </div>
          {!showWeightForm && <button className="button button-outline" onClick={() => setShowWeightForm(true)}>＋ Log today</button>}
        </div>
        <article className="card quick-weight-card">
          <div className="weight-stamp" aria-hidden="true">↗</div>
          <div className="quick-weight-copy">
            <p className="eyebrow">LATEST ENTRY</p>
            {latestWeight ? (
              <strong>{Number(latestWeight.weight_kg).toFixed(1)} <span>kg</span></strong>
            ) : (
              <strong className="weight-empty">No weigh-ins yet</strong>
            )}
            {latestWeight && <p>{formatDate(latestWeight.measured_at)}</p>}
          </div>
          {showWeightForm && (
            <div className="quick-weight-editor">
              <WeighInForm
                compact
                busy={busy}
                onCancel={() => setShowWeightForm(false)}
                onSave={async (payload) => {
                  const saved = await onWeighInSave(payload);
                  if (saved) setShowWeightForm(false);
                }}
              />
            </div>
          )}
        </article>
      </section>
    </>
  );
}

function SavedMealRow({ savedMeal, busy, onLog, onEdit, onDelete }) {
  return (
    <article className="card saved-meal-row">
      <div className="saved-meal-main">
        <div className="meal-title-line">
          <h3>{savedMeal.name}</h3>
          <span className="meal-calories">{savedMeal.calories.toLocaleString()} <small>kcal</small></span>
        </div>
        <p className="meal-meta">
          P {Number(savedMeal.protein_g).toFixed(0)}g
          <span>·</span> C {Number(savedMeal.carbs_g).toFixed(0)}g
          <span>·</span> F {Number(savedMeal.fat_g).toFixed(0)}g
          <span>·</span> Fi {Number(savedMeal.fibre_g ?? 0).toFixed(0)}g
          <span>·</span> per serving
        </p>
        {savedMeal.health_score != null && <HealthBadge score={savedMeal.health_score} note={savedMeal.health_note} />}
        <div className="saved-meal-actions">
          <button className="button button-primary button-small" disabled={busy} onClick={() => onLog(savedMeal.id, 1)}>Log now</button>
          <button className="text-button" onClick={onEdit}>Edit</button>
          <button className="text-button text-button-danger" onClick={onDelete}>Delete</button>
        </div>
      </div>
    </article>
  );
}

function PhotoMealFlow({ mode, onModeChange, busy, onAnalyze, onLog, onSaveTemplate }) {
  const [photo, setPhoto] = useState(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [caption, setCaption] = useState('');
  const [analysis, setAnalysis] = useState(null);
  const [analysisMode, setAnalysisMode] = useState('photo');
  const [mealName, setMealName] = useState('');
  const [portion, setPortion] = useState(1);
  const [portionInput, setPortionInput] = useState('1');
  const [totals, setTotals] = useState(null);
  const [answers, setAnswers] = useState({});
  const [freeText, setFreeText] = useState('');
  const [compressing, setCompressing] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const [savingBoth, setSavingBoth] = useState(false);

  useEffect(() => {
    if (!photo) { setPreviewUrl(''); return undefined; }
    const url = URL.createObjectURL(photo);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  async function choosePhoto(file) {
    if (!file) return;
    setCompressing(true);
    setPhotoError('');
    try {
      const compressed = await compressPhoto(file);
      setPhoto(compressed);
      setAnalysis(null);
      setTotals(null);
      setPortion(1);
      setPortionInput('1');
    } catch (error) {
      setPhotoError(error.message || 'Could not read this photo. Try a JPEG or PNG.');
    } finally {
      setCompressing(false);
    }
  }

  async function submitAnalysis(refine = false) {
    if (!refine && (mode === 'text' ? !caption.trim() : !photo && !caption.trim())) return;
    const form = new FormData();
    if (photo && (refine ? analysisMode === 'photo' : mode === 'photo')) form.append('image', photo, 'meal.jpg');
    if (caption.trim()) form.append('caption', caption.trim());
    if (refine) {
      form.append('previous_json', JSON.stringify(analysis));
      form.append('answers_json', JSON.stringify({ ...answers, free_text: freeText.trim() }));
    }
    const result = await onAnalyze(form);
    if (result) {
      if (!refine) setAnalysisMode(mode);
      setAnalysis(result);
      setMealName(result.meal_name);
      setPortion(1);
      setPortionInput('1');
      setTotals({
        calories: result.calories,
        protein_g: result.protein_g,
        carbs_g: result.carbs_g,
        fat_g: result.fat_g,
        fibre_g: result.fibre_g,
      });
      setAnswers({});
      setFreeText('');
      setPhotoError('');
    }
  }

  const scaledItems = analysis?.items?.map((item) => ({
    ...item,
    calories: scaled(item.calories, portion, true),
    protein_g: scaled(item.protein_g, portion),
    carbs_g: scaled(item.carbs_g, portion),
    fat_g: scaled(item.fat_g, portion),
    fibre_g: scaled(item.fibre_g, portion),
  })) ?? [];

  function mealPayload() {
    return {
      name: mealName.trim() || analysis.meal_name,
      calories: Number(totals.calories),
      protein_g: Number(totals.protein_g),
      carbohydrates_g: Number(totals.carbs_g),
      fat_g: Number(totals.fat_g),
      fibre_g: Number(totals.fibre_g),
      items_json: scaledItems,
      health_score: analysis.health_score,
      health_note: analysis.health_note,
    };
  }

  async function logMeal() {
    if (await onLog(mealPayload())) reset();
  }

  function savedMealPayload() {
    const payload = mealPayload();
    payload.carbs_g = payload.carbohydrates_g;
    delete payload.carbohydrates_g;
    return payload;
  }

  async function logAndSave() {
    setSavingBoth(true);
    try {
      if (!await onLog(mealPayload())) return;
      if (await onSaveTemplate(savedMealPayload())) reset();
    } finally {
      setSavingBoth(false);
    }
  }

  function reset() {
    setPhoto(null);
    setAnalysis(null);
    setMealName('');
    setTotals(null);
    setPortion(1);
    setPortionInput('1');
    setCaption('');
    setAnswers({});
    setFreeText('');
  }

  return (
    <div className="photo-meal-flow">
      <div className="meal-entry-toggle" role="tablist" aria-label="Meal entry method">
        <button type="button" role="tab" aria-selected={mode === 'photo'} className={mode === 'photo' ? 'selected' : ''} onClick={() => onModeChange('photo')}>Log by photo</button>
        <button type="button" role="tab" aria-selected={mode === 'text'} className={mode === 'text' ? 'selected' : ''} onClick={() => onModeChange('text')}>Log by text</button>
      </div>
      <article className="card photo-card">
        {!analysis && <>
        <div className="photo-prompt">
          <div className="photo-glyph" aria-hidden="true">AI</div>
          <div><strong>{mode === 'text' ? 'Describe what you had.' : 'Add a meal photo.'}</strong><p>Review every estimate before saving.</p></div>
        </div>
        {mode === 'photo' && <>
          {previewUrl && <img className="meal-photo-preview" src={previewUrl} alt="Selected meal" />}
          <div className="photo-actions"><label className="button button-outline photo-file-button">{compressing ? 'Preparing photo...' : photo ? 'Change photo' : 'Choose camera or library'}<input className="file-input-hidden" type="file" accept="image/*" capture="environment" onChange={(event) => choosePhoto(event.target.files?.[0])} /></label></div>
          {photo && <p className="photo-size-note">Compressed to JPEG | {Math.round(photo.size / 1024)} KB | kept only while this review is open</p>}
        </>}
        <label className="caption-field">{mode === 'text' ? 'What did you eat or drink?' : 'Add a caption'} <span>{mode === 'photo' ? 'Optional' : 'Describe your meal or drink'}</span>
          <textarea value={caption} maxLength={1000} onChange={(event) => setCaption(event.target.value)} placeholder={mode === 'text' ? 'For example: 2 eggs on sourdough with butter, or 2 pints and a cheeseburger' : 'Add a short caption'} />
        </label>
        {photoError && <p className="form-error" role="alert">{photoError}</p>}
        <button className="button button-primary" disabled={(mode === 'photo' ? !photo && !caption.trim() : !caption.trim()) || busy || compressing} onClick={() => submitAnalysis()}>{busy ? 'Analyzing...' : 'Analyze'}</button>
        </>}
        {analysis && totals && (
          <div className="analysis-review">
            <div className="review-heading">
              <div><p className="eyebrow">ESTIMATE · REVIEW BEFORE SAVING</p><h3>{analysis.meal_name}</h3></div>
              {analysisMode === 'photo' && previewUrl && <img className="review-thumbnail" src={previewUrl} alt="Meal being reviewed" />}
            </div>
            <label className="meal-name-edit">Meal name
              <input maxLength="200" value={mealName} onChange={(event) => setMealName(event.target.value)} />
            </label>
            <div className="portion-chips" aria-label="Portion multiplier">
              {[0.5, 0.75, 1, 1.25, 1.5, 2].map((factor) => (
                <button className={`chip${portion === factor ? ' chip-selected' : ''}`} key={factor} onClick={() => {
                  setPortion(factor);
                  setPortionInput(String(factor));
                  setTotals({
                    calories: scaled(analysis.calories, factor, true),
                    protein_g: scaled(analysis.protein_g, factor),
                    carbs_g: scaled(analysis.carbs_g, factor),
                    fat_g: scaled(analysis.fat_g, factor),
                    fibre_g: scaled(analysis.fibre_g, factor),
                  });
                }}>{factor}×</button>
              ))}
              <label className="quantity-field">Servings / quantity
                <input type="number" min="0.01" step="0.01" value={portionInput} onChange={(event) => {
                  const inputValue = event.target.value;
                  setPortionInput(inputValue);
                  const factor = Number(inputValue);
                  if (!Number.isFinite(factor) || factor <= 0) return;
                  setPortion(factor);
                  setTotals({
                    calories: scaled(analysis.calories, factor, true),
                    protein_g: scaled(analysis.protein_g, factor),
                    carbs_g: scaled(analysis.carbs_g, factor),
                    fat_g: scaled(analysis.fat_g, factor),
                    fibre_g: scaled(analysis.fibre_g, factor),
                  });
                }} />
              </label>
            </div>
            <div className="analysis-totals">
              {[
                ['calories', 'Calories', 'kcal', '1'],
                ['protein_g', 'Protein', 'g', '0.1'],
                ['carbs_g', 'Carbs', 'g', '0.1'],
                ['fat_g', 'Fat', 'g', '0.1'],
                ['fibre_g', 'Fibre', 'g', '0.1'],
              ].map(([key, label, suffix, step]) => (
                <label key={key}>{label}<span className="input-with-suffix"><input type="number" min="0" step={step} value={totals[key]} onChange={(event) => setTotals((current) => ({ ...current, [key]: event.target.value }))} /><span>{suffix}</span></span></label>
              ))}
            </div>
            <div className="health-score-panel">
              <span className="score-circle">{analysis.health_score}</span>
              <div><p className="eyebrow">FOOD-QUALITY SCORE · CALORIES IGNORED</p><p>{analysis.health_note}</p></div>
            </div>
            <div className="analysis-items">
              <p className="eyebrow">WHAT WE SEE</p>
              {scaledItems.map((item, index) => (
                <div className="analysis-item" key={`${item.name}-${index}`}>
                  <div><strong>{item.name}</strong><small>{item.portion}</small></div>
                  <span>{item.calories} kcal</span>
                  <small>P {item.protein_g} · C {item.carbs_g} · F {item.fat_g} · Fi {item.fibre_g}g</small>
                </div>
              ))}
            </div>
            {analysis.assumptions.length > 0 && (
              <div className="assumptions"><p className="eyebrow">ASSUMPTIONS</p><ul>{analysis.assumptions.map((assumption, index) => <li key={index}>{assumption}</li>)}</ul></div>
            )}
            <div className="refinement-panel">
              <p className="eyebrow">Refine estimate</p>
              {analysis.clarifying_questions.map((question) => (
                <fieldset className="question-block" key={question.id}>
                  <legend>{question.question}</legend>
                  <div className="portion-chips">{question.options.map((option) => (
                    <button type="button" className={`chip${answers[question.id] === option ? ' chip-selected' : ''}`} key={option} onClick={() => setAnswers((current) => ({ ...current, [question.id]: option }))}>{option}</button>
                  ))}</div>
                </fieldset>
              ))}
              <label className="caption-field">Corrections or details
                <textarea value={freeText} maxLength={500} onChange={(event) => setFreeText(event.target.value)} placeholder="Adjust anything? e.g. 'only 2 tbsp hummus' or 'wholemeal bread'" />
              </label>
              <button className="button button-outline" disabled={busy || (!freeText.trim() && !Object.values(answers).some(Boolean))} onClick={() => submitAnalysis(true)}>{busy ? 'Refining...' : 'Refine'}</button>
            </div>
            <div className="form-actions review-actions">
              <button className="button button-primary" disabled={busy || savingBoth} onClick={logMeal}>{busy ? 'Saving...' : 'Log meal'}</button>
              <button className="button button-outline" disabled={busy || savingBoth} onClick={logAndSave}>{savingBoth ? 'Logging and saving...' : 'Log & Save'}</button>
            </div>
          </div>
        )}
      </article>
    </div>
  );
}

function MacroLine({ label, value, color }) {
  return (
    <div className="macro-line">
      <span className={`macro-dot ${color}`} />
      <span>{label}</span>
      <strong>{Number(value).toFixed(0)} <small>g</small></strong>
    </div>
  );
}

function HealthBadge({ score, note }) {
  return <span className="health-badge" title={note || 'Food-quality score'}>Quality {score}/100</span>;
}

function WeighInsView({ weighIns, busy, onSave }) {
  const [editingId, setEditingId] = useState(null);
  const [adding, setAdding] = useState(false);

  return (
    <>
      <section className="page-intro">
        <p className="eyebrow">THE LONGER VIEW</p>
        <div className="section-heading section-heading-page">
          <h1>Weigh-ins</h1>
          {!adding && !editingId && <button className="button button-outline" onClick={() => setAdding(true)}>＋ Add entry</button>}
        </div>
        <p className="muted-copy">A single reading is just a moment. Keep showing up.</p>
      </section>

      {(adding || editingId) && (
        <article className="card form-card weigh-editor-card">
          <div className="form-card-heading">
            <p className="eyebrow">{editingId ? 'EDIT ENTRY' : 'NEW ENTRY'}</p>
            <h3>{editingId ? 'Update your check-in.' : 'Log a weigh-in.'}</h3>
          </div>
          <WeighInForm
            key={editingId ?? 'new-weigh-in'}
            initial={weighIns.find((entry) => entry.id === editingId)}
            busy={busy}
            onCancel={() => { setEditingId(null); setAdding(false); }}
            onSave={async (payload) => {
              const saved = await onSave(payload, editingId);
              if (saved) { setEditingId(null); setAdding(false); }
            }}
          />
        </article>
      )}

      <div className="section-heading history-heading">
        <div>
          <p className="eyebrow">YOUR RECORD</p>
          <h2>Recent history</h2>
        </div>
        <span className="history-count">{weighIns.length} entries</span>
      </div>
      <div className="history-list">
        {weighIns.length ? weighIns.map((entry) => (
          <article className="card history-row" key={entry.id}>
            <div className="history-date-mark"><span />{formatDate(entry.measured_at)}</div>
            <div className="history-value">{Number(entry.weight_kg).toFixed(1)} <small>kg</small></div>
            <button className="button button-quiet button-small" onClick={() => { setEditingId(entry.id); setAdding(false); }}>Edit</button>
          </article>
        )) : (
          <div className="empty-state empty-state-card">
            <span className="empty-sun" aria-hidden="true">✳</span>
            <p>Your weigh-ins will find a home here.</p>
          </div>
        )}
      </div>
    </>
  );
}

function ProfileView({ profile, busy, onSave, onSignOut }) {
  const [editing, setEditing] = useState(false);
  const [values, setValues] = useState({ current_calorie_goal: '', target_weight_kg: '', weekly_rate_kg: '' });

  useEffect(() => {
    setValues({
      current_calorie_goal: profile?.current_calorie_goal ?? '',
      target_weight_kg: profile?.target_weight_kg ?? '',
      weekly_rate_kg: profile?.weekly_rate_kg ?? '',
    });
  }, [profile]);

  const update = (field) => (value) => setValues((current) => ({ ...current, [field]: value }));
  const displayNumber = (value, suffix) => value == null || value === '' ? 'Not set' : `${Number(value).toLocaleString(undefined, { maximumFractionDigits: 2 })} ${suffix}`;

  return (
    <>
      <section className="page-intro">
        <p className="eyebrow">YOUR OWN PACE</p>
        <div className="section-heading section-heading-page">
          <h1>Profile</h1>
          {!editing && <button className="button button-outline" onClick={() => setEditing(true)}>Edit goals</button>}
        </div>
        <p className="muted-copy">Keep your destination in view, without rushing the journey.</p>
      </section>

      {editing ? (
        <article className="card form-card profile-card">
          <div className="form-card-heading">
            <p className="eyebrow">YOUR TARGETS</p>
            <h3>Make these yours.</h3>
          </div>
          <form
            className="stack-form"
            onSubmit={async (event) => {
              event.preventDefault();
              const result = await onSave({
                current_calorie_goal: values.current_calorie_goal ? Number(values.current_calorie_goal) : null,
                target_weight_kg: values.target_weight_kg ? Number(values.target_weight_kg) : null,
                weekly_rate_kg: values.weekly_rate_kg ? Number(values.weekly_rate_kg) : null,
              });
              if (result) setEditing(false);
            }}
          >
            <NumberField label="Current calorie goal" name="current_calorie_goal" value={values.current_calorie_goal} onChange={update('current_calorie_goal')} min="1" suffix="kcal / day" />
            <div className="form-grid form-grid-two">
              <NumberField label="Target weight" name="target_weight_kg" value={values.target_weight_kg} onChange={update('target_weight_kg')} min="0.1" step="0.1" suffix="kg" required={false} />
              <NumberField label="Weekly rate" name="weekly_rate_kg" value={values.weekly_rate_kg} onChange={update('weekly_rate_kg')} min="0.1" step="0.1" suffix="kg / week" required={false} />
            </div>
            <p className="form-hint">These are your reference goals. Calorie adjustments are not automated.</p>
            <div className="form-actions">
              <button className="button button-primary" disabled={busy}>{busy ? 'Saving…' : 'Save goals'}</button>
              <button className="button button-quiet" type="button" onClick={() => setEditing(false)}>Cancel</button>
            </div>
          </form>
        </article>
      ) : (
        <section className="profile-summary">
          <article className="card profile-feature">
            <span className="profile-orbit" aria-hidden="true">◎</span>
            <p className="eyebrow">DAILY CALORIE GOAL</p>
            <strong>{displayNumber(profile?.current_calorie_goal, 'kcal')}</strong>
            <p>A steady reference for today.</p>
          </article>
          <article className="card profile-detail">
            <div className="detail-mark">01</div>
            <div><p className="eyebrow">TARGET WEIGHT</p><strong>{displayNumber(profile?.target_weight_kg, 'kg')}</strong></div>
          </article>
          <article className="card profile-detail">
            <div className="detail-mark">02</div>
            <div><p className="eyebrow">WEEKLY RATE</p><strong>{displayNumber(profile?.weekly_rate_kg, 'kg / week')}</strong></div>
          </article>
          <p className="form-hint profile-note">Goal values are saved to your private profile. Adaptive TDEE estimates are shown in Analysis; calorie targets are not changed automatically.</p>
        </section>
      )}

      <section className="account-card">
        <div className="account-copy">
          <span className="account-lock" aria-hidden="true">⌑</span>
          <div><strong>Private to you</strong><p>Your app passcode protects every saved entry.</p></div>
        </div>
        <button className="text-button" onClick={onSignOut}>Sign out / change passcode</button>
      </section>
    </>
  );
}

const ANALYSIS_RANGES = ['7d', '30d', '90d', '1y'];
const ACTIVITY_OPTIONS = [
  ['sedentary', 'Sedentary'],
  ['light', 'Light'],
  ['moderate', 'Moderate'],
  ['very', 'Very active'],
  ['extra', 'Extra active'],
];

function AnalysisView({
  analysis,
  weights,
  profile,
  range,
  onRangeChange,
  selectedDate,
  busy,
  analysisLoading,
  onWeightSave,
  onProfileSave,
  onReload,
}) {
  const [weightDate, setWeightDate] = useState(selectedDate);
  const [weightValue, setWeightValue] = useState('');
  const [profileOpen, setProfileOpen] = useState(false);
  const target = analysis?.calorie_target ?? profile?.manual_calorie_target ?? profile?.current_calorie_goal;

  useEffect(() => setWeightDate(selectedDate), [selectedDate]);

  async function saveWeight(event) {
    event.preventDefault();
    const result = await onWeightSave({ date: weightDate, weight_kg: Number(weightValue) });
    if (result) {
      setWeightValue('');
      await onReload();
    }
  }

  async function saveProfile(payload) {
    const result = await onProfileSave(payload);
    if (result) await onReload();
    return result;
  }

  const delta = analysis?.avg_calories != null && target != null
    ? analysis.avg_calories - Number(target)
    : null;

  return (
    <>
      <section className="page-intro analysis-intro">
        <p className="eyebrow">YOUR PATTERNS, OVER TIME</p>
        <div className="section-heading section-heading-page"><h1>Analysis</h1></div>
        <p className="muted-copy">Use your logged meals and weight trend to understand your energy needs.</p>
      </section>

      <div className="analysis-range-toggle" role="tablist" aria-label="Analysis date range">
        {ANALYSIS_RANGES.map((option) => (
          <button key={option} role="tab" aria-selected={range === option} className={range === option ? 'selected' : ''} onClick={() => onRangeChange(option)}>{option}</button>
        ))}
      </div>
      {analysisLoading && <p className="form-hint analysis-loading">Updating analysis...</p>}

      <section className="analysis-summary-grid" aria-label="Analysis summary">
        <article className="card analysis-summary-card analysis-calories-card">
          <p className="eyebrow">AVG DAILY CALORIES</p>
          <strong>{analysis?.avg_calories == null ? '—' : Math.round(analysis.avg_calories).toLocaleString()} <small>kcal</small></strong>
          <span>{delta == null ? 'Set a calorie target to compare.' : `${Math.abs(Math.round(delta)).toLocaleString()} kcal ${delta > 0 ? 'above' : delta < 0 ? 'below' : 'at'} target`}</span>
          <span>Avg across {analysis?.logged_days_count ?? 0} logged days</span>
        </article>
        <article className="card analysis-summary-card">
          <p className="eyebrow">AVG MACROS</p>
          <div className="analysis-macro-grid">
            {[
              ['Protein', analysis?.avg_protein_g],
              ['Carbs', analysis?.avg_carbs_g],
              ['Fat', analysis?.avg_fat_g],
              ['Fibre', analysis?.avg_fibre_g],
            ].map(([label, value]) => <div key={label}><span>{label}</span><strong>{value == null ? '—' : `${Number(value).toFixed(1)}g`}</strong></div>)}
          </div>
        </article>
        <article className="card analysis-summary-card">
          <div className="analysis-card-title"><p className="eyebrow">ESTIMATED TDEE</p><span className={`tdee-badge ${analysis?.tdee_source === 'adaptive' ? 'tdee-adaptive' : ''}`}>{analysis?.tdee_source === 'adaptive' ? 'Adaptive' : 'Formula estimate — calibrating'}</span></div>
          <strong>{analysis?.active_tdee == null ? '—' : `${Math.round(analysis.active_tdee).toLocaleString()} `}<small>{analysis?.active_tdee == null ? 'Complete profile' : 'kcal/day'}</small></strong>
          {analysis?.formula_tdee == null && <button className="text-button analysis-profile-link" onClick={() => {
            setProfileOpen(true);
            document.getElementById('analysis-profile-details')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }}>Fill in Profile details and log a weight</button>}
        </article>
        <article className="card analysis-summary-card">
          <p className="eyebrow">AVG SURPLUS / DEFICIT</p>
          <strong>{analysis?.avg_surplus_deficit == null ? '—' : `${Math.round(analysis.avg_surplus_deficit).toLocaleString()} `}<small>{analysis?.avg_surplus_deficit == null ? 'kcal/day' : 'kcal/day'}</small></strong>
          <span>{analysis?.avg_surplus_deficit == null ? 'Needs logged calories and an estimated TDEE.' : analysis.avg_surplus_deficit > 0 ? 'Average intake above TDEE' : 'Average intake below TDEE'}</span>
        </article>
        <article className="card analysis-summary-card">
          <p className="eyebrow">EXPECTED WEIGHT CHANGE</p>
          <strong>{analysis?.expected_change_kg_per_week == null ? '—' : `${analysis.expected_change_kg_per_week.toFixed(2)} `}<small>kg/week</small></strong>
          <span>{analysis?.expected_change_kg_per_month == null ? '— kg/month' : `${analysis.expected_change_kg_per_month.toFixed(2)} kg/month`}</span>
        </article>
      </section>

      <section className="section-block analysis-chart-section">
        <div className="section-heading analysis-section-heading">
          <div><p className="eyebrow">BODY WEIGHT</p><h2>Weight &amp; trend</h2></div>
          <span className="history-count">{weights.length} entries</span>
        </div>
        <form className="weight-log-inline" onSubmit={saveWeight}>
          <label>Date<input type="date" value={weightDate} max={localDateString()} onChange={(event) => setWeightDate(event.target.value)} required /></label>
          <label>Weight<input type="number" min="0.1" max="1000" step="0.1" value={weightValue} onChange={(event) => setWeightValue(event.target.value)} placeholder="kg" required /></label>
          <button className="button button-primary" disabled={busy}>{busy ? 'Saving...' : 'Log weight'}</button>
        </form>
        <article className="card analysis-chart-card">
          <div className="chart-legend"><span><i className="legend-dot actual-dot" /> Actual</span><span><i className="legend-line trend-line" /> EMA trend</span></div>
          <WeightTrendChart data={analysis?.weight_trend ?? []} />
          {analysis?.actual_change_kg != null && (
            <p className="trend-comparison">Expected: {analysis.expected_change_kg_per_week == null ? '—' : `${analysis.expected_change_kg_per_week.toFixed(2)} kg/week`} <span>·</span> Actual trend change: {analysis.actual_change_kg > 0 ? '+' : ''}{analysis.actual_change_kg.toFixed(2)} kg</p>
          )}
        </article>
      </section>

      <section className="section-block analysis-chart-section">
        <div className="section-heading analysis-section-heading">
          <div><p className="eyebrow">MEAL LOGGING</p><h2>Calorie consistency</h2></div>
        </div>
        <article className="card analysis-chart-card">
          <div className="chart-legend">
            <span><i className="legend-dot calorie-dot" /> Daily calories</span>
            {target != null && <span><i className="legend-line target-line" /> Daily target</span>}
            {analysis?.active_tdee != null && <span><i className="legend-line tdee-line" /> TDEE</span>}
          </div>
          <CaloriesChart data={analysis?.daily_calories ?? []} target={target} tdee={analysis?.active_tdee} />
        </article>
      </section>

      <section className="section-block analysis-profile-section" id="analysis-profile-details">
        <details open={profileOpen} onToggle={(event) => setProfileOpen(event.currentTarget.open)}>
          <summary><span><span className="eyebrow">PERSONAL DETAILS</span><strong>Profile details</strong></span><span className="profile-summary-action">Edit for formula TDEE</span></summary>
          <ProfileDetailsForm profile={profile} busy={busy} onSave={saveProfile} />
        </details>
      </section>
    </>
  );
}

function WeightTrendChart({ data }) {
  const actual = data.filter((point) => point.actual_kg != null);
  if (!actual.length) return <div className="chart-empty">Log weight entries to see your trend.</div>;
  const values = data.flatMap((point) => [point.actual_kg, point.trend_kg]).filter((value) => value != null);
  const min = Math.min(...values) - 0.5;
  const max = Math.max(...values) + 0.5;
  const width = 720;
  const height = 230;
  const pad = { top: 16, right: 15, bottom: 30, left: 48 };
  const x = (index) => pad.left + (index / Math.max(data.length - 1, 1)) * (width - pad.left - pad.right);
  const y = (value) => pad.top + ((max - value) / (max - min || 1)) * (height - pad.top - pad.bottom);
  const trendPoints = data.map((point, index) => point.trend_kg == null ? null : `${x(index)},${y(point.trend_kg)}`).filter(Boolean).join(' ');
  return (
    <svg className="analysis-svg" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Actual weigh-ins and EMA weight trend">
      {[0, 1, 2, 3].map((step) => {
        const value = min + ((max - min) * step / 3);
        return <g key={step}><line x1={pad.left} x2={width - pad.right} y1={y(value)} y2={y(value)} className="chart-gridline" /><text x={pad.left - 8} y={y(value) + 4} textAnchor="end" className="chart-axis-label">{value.toFixed(1)}</text></g>;
      })}
      {trendPoints && <polyline points={trendPoints} className="weight-trend-path" />}
      {data.map((point, index) => point.actual_kg == null ? null : <circle key={point.date} cx={x(index)} cy={y(point.actual_kg)} r="4" className="weight-actual-point"><title>{point.date}: {Number(point.actual_kg).toFixed(1)} kg</title></circle>)}
      <text x={pad.left} y={height - 7} className="chart-axis-label">{data[0]?.date}</text>
      <text x={width - pad.right} y={height - 7} textAnchor="end" className="chart-axis-label">{data[data.length - 1]?.date}</text>
    </svg>
  );
}

function CaloriesChart({ data, target, tdee }) {
  if (!data.length) return <div className="chart-empty">Log meals to see your daily calories.</div>;
  const values = [...data.map((point) => point.calories), target, tdee].filter((value) => value != null).map(Number);
  const max = Math.max(500, ...values) * 1.12;
  const width = 720;
  const height = 230;
  const pad = { top: 15, right: 15, bottom: 30, left: 45 };
  const plotWidth = width - pad.left - pad.right;
  const plotHeight = height - pad.top - pad.bottom;
  const step = plotWidth / data.length;
  const barWidth = Math.max(1, step * 0.68);
  const y = (value) => pad.top + plotHeight - (Number(value) / max) * plotHeight;
  return (
    <svg className="analysis-svg" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Daily logged calories with target and TDEE lines">
      {[0, 1, 2, 3].map((stepIndex) => {
        const value = max * stepIndex / 3;
        return <g key={stepIndex}><line x1={pad.left} x2={width - pad.right} y1={y(value)} y2={y(value)} className="chart-gridline" /><text x={pad.left - 7} y={y(value) + 4} textAnchor="end" className="chart-axis-label">{Math.round(value)}</text></g>;
      })}
      {data.map((point, index) => {
        const barHeight = (Number(point.calories) / max) * plotHeight;
        return <rect key={point.date} x={pad.left + index * step + (step - barWidth) / 2} y={y(point.calories)} width={barWidth} height={barHeight} rx={Math.min(3, barWidth / 2)} className="calorie-bar"><title>{point.date}: {point.calories} kcal</title></rect>;
      })}
      {target != null && <line x1={pad.left} x2={width - pad.right} y1={y(target)} y2={y(target)} className="calorie-target-path" />}
      {tdee != null && <line x1={pad.left} x2={width - pad.right} y1={y(tdee)} y2={y(tdee)} className="calorie-tdee-path" />}
      <text x={pad.left} y={height - 7} className="chart-axis-label">{data[0]?.date}</text>
      <text x={width - pad.right} y={height - 7} textAnchor="end" className="chart-axis-label">{data[data.length - 1]?.date}</text>
    </svg>
  );
}

function ProfileDetailsForm({ profile, busy, onSave }) {
  const [values, setValues] = useState({});
  useEffect(() => {
    setValues({
      sex: profile?.sex ?? '',
      age: profile?.age ?? '',
      height_cm: profile?.height_cm ?? '',
      activity_level: profile?.activity_level ?? '',
      goal: profile?.goal ?? '',
      target_rate_kg_per_week: profile?.target_rate_kg_per_week ?? '',
      manual_calorie_target: profile?.manual_calorie_target ?? '',
    });
  }, [profile]);
  const update = (field) => (event) => setValues((current) => ({ ...current, [field]: event.target.value }));

  return (
    <form className="stack-form profile-details-form" onSubmit={async (event) => {
      event.preventDefault();
      await onSave({
        sex: values.sex,
        age: Number(values.age),
        height_cm: Number(values.height_cm),
        activity_level: values.activity_level,
        goal: values.goal,
        target_rate_kg_per_week: Number(values.target_rate_kg_per_week),
        manual_calorie_target: values.manual_calorie_target ? Number(values.manual_calorie_target) : null,
      });
    }}>
      <div className="form-grid form-grid-two">
        <label>Sex<select value={values.sex} onChange={update('sex')} required><option value="">Select</option><option value="female">Female</option><option value="male">Male</option></select></label>
        <NumberField label="Age" name="age" min="13" max="120" value={values.age} onChange={(value) => setValues((current) => ({ ...current, age: value }))} suffix="years" />
        <NumberField label="Height" name="height_cm" min="80" max="250" step="0.1" value={values.height_cm} onChange={(value) => setValues((current) => ({ ...current, height_cm: value }))} suffix="cm" />
        <label>Activity level<select value={values.activity_level} onChange={update('activity_level')} required><option value="">Select</option>{ACTIVITY_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label>Goal<select value={values.goal} onChange={update('goal')} required><option value="">Select</option><option value="lose">Lose weight</option><option value="maintain">Maintain</option><option value="gain">Gain weight</option></select></label>
        <NumberField label="Target rate" name="target_rate_kg_per_week" min="0" max="5" step="0.05" value={values.target_rate_kg_per_week} onChange={(value) => setValues((current) => ({ ...current, target_rate_kg_per_week: value }))} suffix="kg/week" />
      </div>
      <NumberField label="Manual calorie target override (optional)" name="manual_calorie_target" min="1" value={values.manual_calorie_target} onChange={(value) => setValues((current) => ({ ...current, manual_calorie_target: value }))} suffix="kcal/day" required={false} />
      <p className="form-hint">Formula TDEE uses Mifflin-St Jeor and your latest logged weight. The manual target only changes the comparison target.</p>
      <button className="button button-primary" disabled={busy}>{busy ? 'Saving...' : 'Save profile details'}</button>
    </form>
  );
}

function App() {
  const [passcode, setPasscode] = useState(() => window.localStorage.getItem(PASSCODE_KEY) ?? '');
  const [authMessage, setAuthMessage] = useState('');
  const [activeTab, setActiveTab] = useState('today');
  const [selectedDate, setSelectedDate] = useState(() => localDateString());
  const [today, setToday] = useState(null);
  const [weighIns, setWeighIns] = useState([]);
  const [savedMeals, setSavedMeals] = useState([]);
  const [profile, setProfile] = useState(null);
  const [analysisData, setAnalysisData] = useState(null);
  const [analysisWeights, setAnalysisWeights] = useState([]);
  const [analysisRange, setAnalysisRange] = useState('30d');
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const [loading, setLoading] = useState(Boolean(passcode));
  const [busy, setBusy] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const currentDate = localDateString();

  const signOut = useCallback((message = 'Enter your app passcode to continue.') => {
    window.localStorage.removeItem(PASSCODE_KEY);
    setPasscode('');
    setToday(null);
    setWeighIns([]);
    setSavedMeals([]);
    setProfile(null);
    setAnalysisData(null);
    setAnalysisWeights([]);
    setError('');
    setNotice('');
    setAuthMessage(message);
    setLoading(false);
  }, []);

  const loadData = useCallback(async (code, day = selectedDate) => {
    const [todayData, weighInData, profileData, savedMealData] = await Promise.all([
      apiRequest(`/api/today?date=${encodeURIComponent(day)}`, { passcode: code }),
      apiRequest('/api/weigh-ins', { passcode: code }),
      apiRequest('/api/profile', { passcode: code }),
      apiRequest('/api/saved-meals', { passcode: code }),
    ]);
    setToday(todayData);
    setWeighIns(weighInData);
    setProfile(profileData);
    setSavedMeals(savedMealData);
  }, [selectedDate]);

  const loadAnalysisData = useCallback(async (range = analysisRange) => {
    if (!passcode) return false;
    setAnalysisLoading(true);
    try {
      const [analysisResult, weightResult] = await Promise.all([
        apiRequest(`/api/analysis?range=${encodeURIComponent(range)}`, { passcode }),
        apiRequest(`/api/weights?range=${encodeURIComponent(range)}`, { passcode }),
      ]);
      setAnalysisData(analysisResult);
      setAnalysisWeights(weightResult);
      return true;
    } catch (requestError) {
      if (requestError instanceof UnauthorizedError) signOut(requestError.message);
      else setError(requestError.message);
      return false;
    } finally {
      setAnalysisLoading(false);
    }
  }, [analysisRange, passcode, signOut]);

  useEffect(() => {
    if (!passcode) return undefined;
    let active = true;
    setLoading(true);
    setError('');
    loadData(passcode, selectedDate)
      .catch((requestError) => {
        if (!active) return;
        if (requestError instanceof UnauthorizedError) {
          signOut(requestError.message);
        } else {
          setError(requestError.message);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [passcode, selectedDate, loadData, signOut]);

  useEffect(() => {
    if (passcode && activeTab === 'analysis') loadAnalysisData(analysisRange);
  }, [passcode, activeTab, analysisRange, loadAnalysisData]);

  async function handleUnlock(candidate) {
    setUnlocking(true);
    setAuthMessage('');
    try {
      await apiRequest(`/api/today?date=${encodeURIComponent(selectedDate)}`, { passcode: candidate });
      window.localStorage.setItem(PASSCODE_KEY, candidate);
      setPasscode(candidate);
      setLoading(true);
      setError('');
    } catch (requestError) {
      setAuthMessage(requestError instanceof UnauthorizedError ? 'That passcode did not match.' : requestError.message);
    } finally {
      setUnlocking(false);
    }
  }

  async function refresh() {
    await loadData(passcode, selectedDate);
  }

  async function retryLoad() {
    setLoading(true);
    setError('');
    try {
      await refresh();
    } catch (requestError) {
      if (requestError instanceof UnauthorizedError) signOut(requestError.message);
      else setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }

  async function analyzePhoto(formData) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      return await apiRequest('/api/meals/analyze', { passcode, method: 'POST', body: formData });
    } catch (requestError) {
      if (requestError instanceof UnauthorizedError) signOut(requestError.message);
      else setError(requestError.message);
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function perform(action, successMessage) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await action();
      await refresh();
      setNotice(successMessage);
      return result ?? true;
    } catch (requestError) {
      if (requestError instanceof UnauthorizedError) signOut(requestError.message);
      else setError(requestError.message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  if (!passcode) {
    return <UnlockScreen onUnlock={handleUnlock} message={authMessage} busy={unlocking} />;
  }

  return (
    <div className="app-shell">
      <header className="app-header">
        <a className="wordmark" href="/" onClick={(event) => { event.preventDefault(); setActiveTab('today'); }}>
          <span className="brand-mark brand-mark-small" aria-hidden="true">D</span>
          <span>daywell<span className="wordmark-dot">.</span></span>
        </a>
        <button className="header-signout" onClick={() => signOut()}>Sign out</button>
      </header>

      {loading && <div className="loading-strip"><span /> Gathering your day…</div>}
      {error && (
        <div className="app-alert" role="alert">
          <span>{error}</span>
          <button className="text-button" onClick={retryLoad}>Try again</button>
        </div>
      )}
      {notice && <div className="app-notice" role="status">{notice}</div>}

      <main className="main-content">
        {activeTab === 'today' && (
          <TodayView
            today={today}
            selectedDate={selectedDate}
            currentDate={currentDate}
            onSelectedDateChange={setSelectedDate}
            weighIns={weighIns}
            savedMeals={savedMeals}
            busy={busy}
            onLogSavedMeal={(id, servings) => perform(
              () => apiRequest(`/api/saved-meals/${id}/log?date=${encodeURIComponent(selectedDate)}`, {
                passcode,
                method: 'POST',
                body: { servings },
              }),
              'Saved meal logged.',
            )}
            onSavedMealSave={(payload, savedMealId) => perform(
              () => apiRequest(savedMealId ? `/api/saved-meals/${savedMealId}` : '/api/saved-meals', {
                passcode,
                method: savedMealId ? 'PUT' : 'POST',
                body: payload,
              }),
              savedMealId ? 'Template updated.' : 'Template saved.',
            )}
            onSavedMealDelete={(savedMealId) => perform(
              () => apiRequest(`/api/saved-meals/${savedMealId}`, { passcode, method: 'DELETE' }),
              'Template deleted.',
            )}
            onSaveTemplate={(meal) => perform(
              () => apiRequest('/api/saved-meals', {
                passcode,
                method: 'POST',
                body: getSavedMealPayload(meal),
              }),
              'Saved as a reusable template.',
            )}
            onMealDelete={(mealId) => perform(
              () => apiRequest(`/api/meals/${mealId}`, { passcode, method: 'DELETE' }),
              'Meal deleted.',
            )}
            onWeighInSave={(payload) => perform(
              () => apiRequest('/api/weigh-ins', { passcode, method: 'POST', body: payload }),
              'Weigh-in saved.',
            )}
            onAnalyzePhoto={analyzePhoto}
            onLogAnalyzedMeal={(payload) => perform(
              () => apiRequest(`/api/meals?date=${encodeURIComponent(selectedDate)}`, { passcode, method: 'POST', body: payload }),
              'Meal logged.',
            )}
            onSaveAnalyzedTemplate={(payload) => perform(
              () => apiRequest('/api/saved-meals', { passcode, method: 'POST', body: payload }),
              'Saved as a reusable template.',
            )}
          />
        )}
        {activeTab === 'analysis' && (
          <AnalysisView
            analysis={analysisData}
            weights={analysisWeights}
            profile={profile}
            range={analysisRange}
            onRangeChange={setAnalysisRange}
            selectedDate={selectedDate}
            busy={busy}
            analysisLoading={analysisLoading}
            onWeightSave={(payload) => perform(
              () => apiRequest('/api/weights', { passcode, method: 'POST', body: payload }),
              'Weight logged.',
            )}
            onProfileSave={(payload) => perform(
              () => apiRequest('/api/profile', { passcode, method: 'PUT', body: payload }),
              'Profile details saved.',
            )}
            onReload={() => loadAnalysisData(analysisRange)}
          />
        )}
        {activeTab === 'weigh-ins' && (
          <WeighInsView
            weighIns={weighIns}
            busy={busy}
            onSave={(payload, id) => perform(
              () => apiRequest(id ? `/api/weigh-ins/${id}` : '/api/weigh-ins', {
                passcode,
                method: id ? 'PUT' : 'POST',
                body: payload,
              }),
              id ? 'Weigh-in updated.' : 'Weigh-in saved.',
            )}
          />
        )}
        {activeTab === 'profile' && (
          <ProfileView
            profile={profile}
            busy={busy}
            onSignOut={() => signOut()}
            onSave={(payload) => perform(
              () => apiRequest('/api/profile', { passcode, method: 'PUT', body: payload }),
              'Profile saved.',
            )}
          />
        )}
      </main>

      <nav className="bottom-nav" aria-label="Main navigation">
        {TABS.map((tab) => (
          <button
            className={`nav-tab${activeTab === tab.id ? ' nav-tab-active' : ''}`}
            key={tab.id}
            onClick={() => { setActiveTab(tab.id); setError(''); setNotice(''); }}
            aria-current={activeTab === tab.id ? 'page' : undefined}
          >
            <span className="nav-mark" aria-hidden="true">{tab.mark}</span>
            <span>{tab.label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}

export default App;
