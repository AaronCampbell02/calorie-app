import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest, UnauthorizedError } from './api.js';

const PASSCODE_KEY = 'daywell-passcode';
const TABS = [
  { id: 'today', label: 'Today', mark: '01' },
  { id: 'weigh-ins', label: 'Weigh-ins', mark: '02' },
  { id: 'profile', label: 'Profile', mark: '03' },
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

function getMealPayload(form) {
  return {
    name: form.name.trim(),
    calories: Number(form.calories),
    protein_g: Number(form.protein_g || 0),
    carbohydrates_g: Number(form.carbohydrates_g || 0),
    fat_g: Number(form.fat_g || 0),
    fibre_g: Number(form.fibre_g || 0),
    items_json: form.items_json ?? null,
    health_score: form.health_score ?? null,
    health_note: form.health_note ?? null,
    eaten_at: fromInputDateTime(form.eaten_at),
  };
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

function NumberField({ label, name, value, onChange, min = '0', step = '1', suffix, required = true }) {
  return (
    <label>
      {label}
      <span className="input-with-suffix">
        <input
          name={name}
          type="number"
          min={min}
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

function MealForm({ initial, busy, onSave, onCancel, onSaveTemplate }) {
  const [values, setValues] = useState(() => ({
    name: initial?.name ?? '',
    calories: initial?.calories ?? '',
    protein_g: initial?.protein_g ?? 0,
    carbohydrates_g: initial?.carbohydrates_g ?? 0,
    fat_g: initial?.fat_g ?? 0,
    fibre_g: initial?.fibre_g ?? 0,
    items_json: initial?.items_json ?? null,
    health_score: initial?.health_score ?? null,
    health_note: initial?.health_note ?? null,
    eaten_at: toInputDateTime(initial?.eaten_at),
  }));
  const update = (name) => (value) => setValues((current) => ({ ...current, [name]: value }));

  return (
    <form
      className="stack-form editor-form"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(getMealPayload(values));
      }}
    >
      <label>
        Meal name
        <input
          autoFocus
          maxLength="200"
          value={values.name}
          onChange={(event) => update('name')(event.target.value)}
          placeholder="e.g. yoghurt and berries"
          required
        />
      </label>
      <div className="form-grid form-grid-two">
        <NumberField label="Calories" name="calories" value={values.calories} onChange={update('calories')} suffix="kcal" />
        <label>
          Time
          <input type="datetime-local" value={values.eaten_at} onChange={(event) => update('eaten_at')(event.target.value)} required />
        </label>
      </div>
      <p className="field-caption">Macros · grams</p>
      <div className="form-grid form-grid-four">
        <NumberField label="Protein" name="protein_g" value={values.protein_g} onChange={update('protein_g')} step="0.1" suffix="g" />
        <NumberField label="Carbs" name="carbohydrates_g" value={values.carbohydrates_g} onChange={update('carbohydrates_g')} step="0.1" suffix="g" />
        <NumberField label="Fat" name="fat_g" value={values.fat_g} onChange={update('fat_g')} step="0.1" suffix="g" />
        <NumberField label="Fibre" name="fibre_g" value={values.fibre_g} onChange={update('fibre_g')} step="0.1" suffix="g" />
      </div>
      <div className="form-actions">
        <button className="button button-primary" disabled={busy}>{busy ? 'Saving…' : initial ? 'Save changes' : 'Add meal'}</button>
        <button
          className="button button-outline"
          type="button"
          disabled={busy}
          onClick={(event) => {
            if (event.currentTarget.form.reportValidity()) onSaveTemplate(getSavedMealPayload(values));
          }}
        >
          Save as template
        </button>
        <button className="button button-quiet" type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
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
  weighIns,
  savedMeals,
  busy,
  onMealSave,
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
  const photoFlowRef = useRef(null);
  const [editingMeal, setEditingMeal] = useState(null);
  const [addingMeal, setAddingMeal] = useState(false);
  const [editingSavedMeal, setEditingSavedMeal] = useState(null);
  const [addingSavedMeal, setAddingSavedMeal] = useState(false);
  const [showWeightForm, setShowWeightForm] = useState(false);
  const goal = today?.current_calorie_goal;
  const eaten = today?.totals?.calories ?? 0;
  const remaining = goal == null ? null : goal - eaten;
  const latestWeight = weighIns[0];

  return (
    <>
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
            <span className="tiny-mark">TODAY</span>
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

      <PhotoMealFlow
        sectionRef={photoFlowRef}
        busy={busy}
        onAnalyze={onAnalyzePhoto}
        onLog={onLogAnalyzedMeal}
        onSaveTemplate={onSaveAnalyzedTemplate}
      />

      <section className="section-block saved-meals-section">
        <div className="section-heading">
          <div>
            <p className="eyebrow">YOUR REPEAT FAVORITES</p>
            <h2>Saved meals <span className="count-pill">{savedMeals.length}</span></h2>
          </div>
          <button className="button button-outline photo-template-shortcut" onClick={() => photoFlowRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>Create from Photo / AI</button>
          {!addingSavedMeal && !editingSavedMeal && (
            <button className="button button-outline" onClick={() => setAddingSavedMeal(true)}><span aria-hidden="true">＋</span> New template</button>
          )}
        </div>

        {(addingSavedMeal || editingSavedMeal) && (
          <article className="card form-card saved-meal-editor">
            <div className="form-card-heading">
              <p className="eyebrow">{editingSavedMeal ? 'EDIT TEMPLATE' : 'NEW TEMPLATE'}</p>
              <h3>{editingSavedMeal ? 'Keep this one handy.' : 'Save a meal to repeat.'}</h3>
            </div>
            <SavedMealForm
              key={editingSavedMeal?.id ?? 'new-saved-meal'}
              initial={editingSavedMeal}
              busy={busy}
              onSave={async (payload) => {
                const saved = await onSavedMealSave(payload, editingSavedMeal?.id);
                if (saved) { setEditingSavedMeal(null); setAddingSavedMeal(false); }
              }}
              onCancel={() => { setEditingSavedMeal(null); setAddingSavedMeal(false); }}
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
              onEdit={() => { setEditingSavedMeal(savedMeal); setAddingSavedMeal(false); }}
              onDelete={() => onSavedMealDelete(savedMeal.id)}
            />
          ))}
          {!savedMeals.length && !addingSavedMeal && (
            <div className="saved-empty-state">Save a favorite here for a quick log next time.</div>
          )}
        </div>
      </section>

      <section className="section-block">
        <div className="section-heading">
          <div>
            <p className="eyebrow">NOURISHMENT</p>
            <h2>Meals <span className="count-pill">{today?.meals?.length ?? 0}</span></h2>
          </div>
          {!addingMeal && !editingMeal && (
            <button className="button button-outline" onClick={() => setAddingMeal(true)}><span aria-hidden="true">＋</span> Add meal</button>
          )}
        </div>

        {(addingMeal || editingMeal) && (
          <article className="card form-card">
            <div className="form-card-heading">
              <p className="eyebrow">{editingMeal ? 'EDIT ENTRY' : 'NEW ENTRY'}</p>
              <h3>{editingMeal ? 'A small adjustment.' : 'What did you have?'}</h3>
            </div>
            <MealForm
              key={editingMeal?.id ?? 'new-meal'}
              initial={editingMeal}
              busy={busy}
              onSaveTemplate={onSaveTemplate}
              onSave={async (payload) => {
                const saved = await onMealSave(payload, editingMeal?.id);
                if (saved) { setEditingMeal(null); setAddingMeal(false); }
              }}
              onCancel={() => { setEditingMeal(null); setAddingMeal(false); }}
            />
          </article>
        )}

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
                  <button className="text-button" onClick={() => { setEditingMeal(meal); setAddingMeal(false); }}>Edit</button>
                  <button className="text-button text-button-danger" onClick={() => onMealDelete(meal.id)}>Delete</button>
                  <button className="text-button" onClick={() => onSaveTemplate(getSavedMealPayload(meal))}>Save as template</button>
                </div>
              </div>
            </article>
          )) : !addingMeal && (
            <div className="empty-state">
              <span className="empty-sun" aria-hidden="true">✳</span>
              <p>Your first meal is a good place to begin.</p>
            </div>
          )}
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
  const [servings, setServings] = useState('1');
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
          <label className="servings-field">
            Servings
            <input type="number" min="0.1" step="0.1" value={servings} onChange={(event) => setServings(event.target.value)} />
          </label>
          <button className="button button-primary button-small" disabled={busy || !Number(servings)} onClick={() => onLog(savedMeal.id, Number(servings))}>Log now</button>
          <button className="text-button" onClick={onEdit}>Edit</button>
          <button className="text-button text-button-danger" onClick={onDelete}>Delete</button>
        </div>
      </div>
    </article>
  );
}

function PhotoMealFlow({ sectionRef, busy, onAnalyze, onLog, onSaveTemplate }) {
  const [photo, setPhoto] = useState(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [caption, setCaption] = useState('');
  const [analysis, setAnalysis] = useState(null);
  const [mealName, setMealName] = useState('');
  const [portion, setPortion] = useState(1);
  const [portionInput, setPortionInput] = useState('1');
  const [totals, setTotals] = useState(null);
  const [answers, setAnswers] = useState({});
  const [freeText, setFreeText] = useState('');
  const [compressing, setCompressing] = useState(false);
  const [photoError, setPhotoError] = useState('');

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
    if (!photo) return;
    const form = new FormData();
    if (photo) form.append('image', photo, 'meal.jpg');
    if (caption.trim()) form.append('caption', caption.trim());
    if (refine) {
      form.append('previous_json', JSON.stringify(analysis));
      form.append('answers_json', JSON.stringify({ ...answers, free_text: freeText.trim() }));
    }
    const result = await onAnalyze(form);
    if (result) {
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

  async function saveTemplate() {
    const payload = mealPayload();
    payload.carbs_g = payload.carbohydrates_g;
    delete payload.carbohydrates_g;
    if (await onSaveTemplate(payload)) reset();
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
    <section className="section-block photo-meal-section" ref={sectionRef}>
      <div className="section-heading">
        <div>
          <p className="eyebrow">A CLEARER WAY TO LOG</p>
          <h2>Meal photo</h2>
        </div>
        {analysis && <button className="text-button" onClick={reset}>Start over</button>}
      </div>
      <article className="card photo-card">
        {!analysis && (
          <>
            <div className="photo-prompt">
              <div className="photo-glyph" aria-hidden="true">◉</div>
              <div><strong>Show us what’s on your plate—or describe it.</strong><p>Photo or text both work. Review every estimate before saving.</p></div>
            </div>
            {previewUrl && <img className="meal-photo-preview" src={previewUrl} alt="Selected meal" />}
            <div className="photo-actions">
              <label className="button button-primary photo-file-button">
                {compressing ? 'Preparing photo…' : 'Log with Camera / Photo'}
                <input className="file-input-hidden" type="file" accept="image/*" capture="environment" onChange={(event) => choosePhoto(event.target.files?.[0])} />
              </label>
              <label className="text-button photo-library-button">
                Choose from library
                <input className="file-input-hidden" type="file" accept="image/*" onChange={(event) => choosePhoto(event.target.files?.[0])} />
              </label>
            </div>
            {photo && <p className="photo-size-note">Compressed to JPEG · {Math.round(photo.size / 1024)} KB · kept only while this review is open</p>}
            <label className="caption-field">What did you eat or drink? <span>{photo ? 'Optional with a photo' : 'Describe it to analyze without a photo'}</span>
              <textarea value={caption} maxLength={1000} onChange={(event) => setCaption(event.target.value)} placeholder="For example: two pints of lager and half a portion of fish and chips" />
            </label>
            {photoError && <p className="form-error" role="alert">{photoError}</p>}
            <button className="button button-primary" disabled={(!photo && !caption.trim()) || busy || compressing} onClick={() => submitAnalysis()}>
              {busy ? 'Analyzing…' : 'Analyze meal'}
            </button>
          </>
        )}

        {analysis && totals && (
          <div className="analysis-review">
            <div className="review-heading">
              <div><p className="eyebrow">ESTIMATE · REVIEW BEFORE SAVING</p><h3>{analysis.meal_name}</h3></div>
              {previewUrl && <img className="review-thumbnail" src={previewUrl} alt="Meal being reviewed" />}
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
            {analysis.clarifying_questions.length > 0 && (
              <div className="refinement-panel">
                <p className="eyebrow">A COUPLE OF DETAILS COULD HELP</p>
                {analysis.clarifying_questions.map((question) => (
                  <fieldset className="question-block" key={question.id}>
                    <legend>{question.question}</legend>
                    <div className="portion-chips">{question.options.map((option) => (
                      <button type="button" className={`chip${answers[question.id] === option ? ' chip-selected' : ''}`} key={option} onClick={() => setAnswers((current) => ({ ...current, [question.id]: option }))}>{option}</button>
                    ))}</div>
                  </fieldset>
                ))}
                <label className="caption-field">Another detail <span>Optional</span>
                  <textarea value={freeText} maxLength={500} onChange={(event) => setFreeText(event.target.value)} placeholder="Add a short clarification" />
                </label>
                <button className="button button-outline" disabled={busy} onClick={() => submitAnalysis(true)}>{busy ? 'Refining…' : 'Refine'}</button>
              </div>
            )}
            <div className="form-actions review-actions">
              <button className="button button-primary" disabled={busy} onClick={logMeal}>{busy ? 'Saving…' : 'Log meal'}</button>
              <button className="button button-outline" disabled={busy} onClick={saveTemplate}>Save as template</button>
            </div>
          </div>
        )}
      </article>
    </section>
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
          <p className="form-hint profile-note">Goal values are saved to your private profile. No adaptive calorie math is active.</p>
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

function App() {
  const [passcode, setPasscode] = useState(() => window.localStorage.getItem(PASSCODE_KEY) ?? '');
  const [authMessage, setAuthMessage] = useState('');
  const [activeTab, setActiveTab] = useState('today');
  const [today, setToday] = useState(null);
  const [weighIns, setWeighIns] = useState([]);
  const [savedMeals, setSavedMeals] = useState([]);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(Boolean(passcode));
  const [busy, setBusy] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const signOut = useCallback((message = 'Enter your app passcode to continue.') => {
    window.localStorage.removeItem(PASSCODE_KEY);
    setPasscode('');
    setToday(null);
    setWeighIns([]);
    setSavedMeals([]);
    setProfile(null);
    setError('');
    setNotice('');
    setAuthMessage(message);
    setLoading(false);
  }, []);

  const loadData = useCallback(async (code) => {
    const [todayData, weighInData, profileData, savedMealData] = await Promise.all([
      apiRequest('/api/today', { passcode: code }),
      apiRequest('/api/weigh-ins', { passcode: code }),
      apiRequest('/api/profile', { passcode: code }),
      apiRequest('/api/saved-meals', { passcode: code }),
    ]);
    setToday(todayData);
    setWeighIns(weighInData);
    setProfile(profileData);
    setSavedMeals(savedMealData);
  }, []);

  useEffect(() => {
    if (!passcode) return undefined;
    let active = true;
    setLoading(true);
    setError('');
    loadData(passcode)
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
  }, [passcode, loadData, signOut]);

  async function handleUnlock(candidate) {
    setUnlocking(true);
    setAuthMessage('');
    try {
      await apiRequest('/api/today', { passcode: candidate });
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
    await loadData(passcode);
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
            weighIns={weighIns}
            savedMeals={savedMeals}
            busy={busy}
            onLogSavedMeal={(id, servings) => perform(
              () => apiRequest(`/api/saved-meals/${id}/log`, {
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
            onMealSave={(payload, mealId) => perform(
              () => apiRequest(mealId ? `/api/meals/${mealId}` : '/api/meals', {
                passcode,
                method: mealId ? 'PUT' : 'POST',
                body: payload,
              }),
              mealId ? 'Meal updated.' : 'Meal added.',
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
              () => apiRequest('/api/meals', { passcode, method: 'POST', body: payload }),
              'Meal logged.',
            )}
            onSaveAnalyzedTemplate={(payload) => perform(
              () => apiRequest('/api/saved-meals', { passcode, method: 'POST', body: payload }),
              'Saved as a reusable template.',
            )}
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
