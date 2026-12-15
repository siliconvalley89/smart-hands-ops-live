import { useEffect, useRef, useState } from 'react';
import { DndContext, DragOverlay, MouseSensor, TouchSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors } from '@dnd-kit/core';
import TechNameWithPhoto from './TechNameWithPhoto';
import {
  BOARD_END_MINUTE,
  BOARD_START_MINUTE,
  findTechConflict,
  getDayPlacement,
  getJobWindow,
  isJobAssigned,
  isJobMovable,
  snapMinute,
} from '../lib/jobTime';
import {
  addPacificDays,
  formatPacific,
  formatPacificDay,
  pacificDayKey,
  pacificDayOf,
  pacificMinuteMs,
  pacificParts,
  pacificWeekDays,
} from '../lib/pacificTime';

const PX_PER_MINUTE = 0.5;
const GRID_HEIGHT = (BOARD_END_MINUTE - BOARD_START_MINUTE) * PX_PER_MINUTE;
const HOUR_LINES = `repeating-linear-gradient(to bottom, transparent 0, transparent ${60 * PX_PER_MINUTE - 1}px, rgba(148,163,184,0.15) ${60 * PX_PER_MINUTE}px)`;
const UNASSIGNED = '__unassigned__';
const MIN_BLOCK_PX = 24;
const GRID_COLUMNS = '140px 40px repeat(7, minmax(130px, 1fr))';
const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const hourLabel = (hour) => `${hour % 12 || 12}${hour < 12 ? 'a' : 'p'}`;

const timeLabel = (ms) => formatPacific(ms, { hour: 'numeric', minute: '2-digit' });
const dayLabel = (day) => formatPacificDay(day, { weekday: 'short', month: 'numeric', day: 'numeric' });
const pad = (value) => String(value).padStart(2, '0');
const todayKey = () => pacificDayKey(pacificDayOf(Date.now()));

function JobCard({ dragId, job, movable, onOpen, className, style, children }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: dragId,
    data: { jobId: job.id, job },
    disabled: !movable,
  });
  const openFromKey = (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onOpen();
    }
  };
  return (
    <div
      ref={setNodeRef}
      {...(movable ? attributes : {})}
      {...(movable ? listeners : {})}
      onClick={movable && onOpen ? onOpen : undefined}
      onKeyDown={movable && onOpen ? openFromKey : undefined}
      title={movable ? 'Drag to reschedule, or tap to move' : `${job.status} jobs cannot be moved`}
      className={`${className} ${movable ? 'cursor-grab select-none touch-manipulation' : 'cursor-default opacity-75'} ${isDragging ? 'opacity-40' : ''}`}
      style={style}
    >
      {children}
    </div>
  );
}

function DayCell({ rowKey, day, enabled, className, style, children }) {
  const dayKey = pacificDayKey(day);
  const { setNodeRef, isOver } = useDroppable({ id: `${rowKey}|${dayKey}`, data: { rowKey, day }, disabled: !enabled });
  return (
    <div ref={setNodeRef} className={`${className} ${isOver ? 'bg-teal-900/30' : ''}`} style={style}>
      {children}
    </div>
  );
}

export default function SchedulingBoard({ activeJobs, techs, onMoveJob }) {
  const [anchor, setAnchor] = useState(() => pacificDayOf(Date.now()));
  const [showGrid, setShowGrid] = useState(() => window.matchMedia('(min-width: 768px)').matches);
  const [moveDraft, setMoveDraft] = useState(null);
  const [moveError, setMoveError] = useState('');
  const [boardError, setBoardError] = useState('');
  const [draggingJob, setDraggingJob] = useState(null);
  const errorRef = useRef(null);
  const formRef = useRef(null);
  const movingJobId = moveDraft?.job.id;
  const days = pacificWeekDays(anchor);
  const today = todayKey();

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 8 } }),
  );

  useEffect(() => {
    if (boardError) errorRef.current?.scrollIntoView({ block: 'nearest' });
  }, [boardError]);

  useEffect(() => {
    if (movingJobId) formRef.current?.scrollIntoView({ block: 'nearest' });
  }, [movingJobId]);

  const techRows = (techs || [])
    .filter((tech) => tech.email)
    .sort((a, b) => (a.name || '').localeCompare(b.name || ''))
    .map((tech) => ({ key: tech.email, tech }));
  const techKeys = new Set(techRows.map((row) => row.key));
  const rowKeyOf = (job) => (techKeys.has(job.assignedTechEmail) ? job.assignedTechEmail : UNASSIGNED);

  const scheduled = activeJobs
    .filter((job) => job.status !== 'Completed')
    .map((job) => ({ job, win: getJobWindow(job), rowKey: rowKeyOf(job) }))
    .filter((item) => item.win)
    .map((item) => ({
      ...item,
      conflicted: Boolean(findTechConflict(item.job, item.job.assignedTechEmail, activeJobs)),
    }));
  const tray = activeJobs.filter((job) => isJobAssigned(job) && !getJobWindow(job));

  const rows = scheduled.some((item) => item.rowKey === UNASSIGNED)
    ? [...techRows, { key: UNASSIGNED, tech: null }]
    : techRows;

  const shiftWeeks = (weeks) => setAnchor((prev) => addPacificDays(prev, weeks * 7));

  const requestMove = async (job, change) => {
    setBoardError('');
    const message = await onMoveJob(job, change);
    if (message) setBoardError(message);
  };

  const handleDragStart = ({ active }) => setDraggingJob(active.data.current.job);

  const handleDragEnd = ({ active, over }) => {
    setDraggingJob(null);
    const translated = active.rect.current.translated;
    if (!over || !translated) return;
    const job = activeJobs.find((item) => item.id === active.data.current.jobId);
    if (!job) return;
    const { rowKey, day } = over.data.current;
    const minute = snapMinute(BOARD_START_MINUTE + (translated.top - over.rect.top) / PX_PER_MINUTE);
    const clamped = Math.min(Math.max(minute, BOARD_START_MINUTE), BOARD_END_MINUTE - 30);
    requestMove(job, { techEmail: rowKey, startMs: pacificMinuteMs(day, clamped) });
  };

  const openMove = (job) => {
    setBoardError('');
    const win = getJobWindow(job);
    const startDay = win ? pacificDayKey(pacificDayOf(win.start)) : null;
    const dayIndex = startDay ? days.findIndex((day) => pacificDayKey(day) === startDay) : -1;
    const start = win ? pacificParts(win.start) : null;
    setMoveDraft({
      job,
      techEmail: job.assignedTechEmail || techRows[0]?.key || '',
      dayIndex: dayIndex >= 0 ? dayIndex : 0,
      time: start ? `${pad(start.hour)}:${pad(start.minute)}` : '08:00',
    });
    setMoveError('');
  };

  const closeMove = () => {
    setMoveDraft(null);
    setMoveError('');
  };

  const submitMove = async (e) => {
    e.preventDefault();
    const [hours, minutes] = moveDraft.time.split(':').map(Number);
    const minute = hours * 60 + minutes;
    if (!Number.isFinite(minute) || minute < BOARD_START_MINUTE || minute > BOARD_END_MINUTE - 30) {
      setMoveError('Choose a start time between 12:00 AM and 11:30 PM.');
      return;
    }
    if (!moveDraft.techEmail) {
      setMoveError('Choose a tech.');
      return;
    }
    const message = await onMoveJob(moveDraft.job, { techEmail: moveDraft.techEmail, startMs: pacificMinuteMs(days[moveDraft.dayIndex], minute) });
    if (message) {
      setMoveError(message);
      return;
    }
    closeMove();
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={pointerWithin}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={() => setDraggingJob(null)}
    >
      <section className="grid gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl bg-slate-800 border border-slate-700 p-4">
          <div>
            <h2 className="text-xl font-semibold text-white">Schedule</h2>
            <p className="text-slate-400 text-sm mt-1">Drag an open job, or tap it and choose Move, to change its time, its tech, or both. All times are Pacific (PT).</p>
          </div>
          <div className="flex items-center gap-2 text-sm">
            <button type="button" onClick={() => shiftWeeks(-1)} className="rounded-2xl border border-slate-600 px-3 py-2 text-slate-200 hover:bg-slate-700 transition">Prev</button>
            <button type="button" onClick={() => setAnchor(pacificDayOf(Date.now()))} className="rounded-2xl border border-slate-600 px-3 py-2 text-slate-200 hover:bg-slate-700 transition">Today</button>
            <button type="button" onClick={() => shiftWeeks(1)} className="rounded-2xl border border-slate-600 px-3 py-2 text-slate-200 hover:bg-slate-700 transition">Next</button>
            <button type="button" onClick={() => setShowGrid((prev) => !prev)} className="rounded-2xl border border-slate-600 px-3 py-2 text-slate-200 hover:bg-slate-700 transition">{showGrid ? 'Collapse' : 'Expand'}</button>
            <span className="ml-2 text-slate-300 whitespace-nowrap">
              {formatPacificDay(days[0], { month: 'short', day: 'numeric' })} – {formatPacificDay(days[6], { month: 'short', day: 'numeric', year: 'numeric' })}
            </span>
          </div>
        </div>

        {moveDraft && (
          <form ref={formRef} onSubmit={submitMove} className="grid gap-3 rounded-3xl border border-teal-700 bg-slate-900 p-4 sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_200px_160px_140px_auto] xl:items-end">
            <div className="min-w-0">
              <div className="text-xs uppercase tracking-[0.2em] text-slate-400">Moving</div>
              <div className="font-semibold text-white truncate">{moveDraft.job.client || 'Job'}{moveDraft.job.task ? ` · ${moveDraft.job.task}` : ''}</div>
            </div>
            <label className="grid gap-1 text-xs text-slate-400">
              Tech
              <select
                value={moveDraft.techEmail}
                onChange={(e) => setMoveDraft((prev) => ({ ...prev, techEmail: e.target.value }))}
                className="rounded-2xl bg-slate-800 border border-slate-600 px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-teal-500"
              >
                {techRows.map((row) => <option key={row.key} value={row.key}>{row.tech.name || row.key}</option>)}
              </select>
            </label>
            <label className="grid gap-1 text-xs text-slate-400">
              Day
              <select
                value={moveDraft.dayIndex}
                onChange={(e) => setMoveDraft((prev) => ({ ...prev, dayIndex: Number(e.target.value) }))}
                className="rounded-2xl bg-slate-800 border border-slate-600 px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-teal-500"
              >
                {days.map((day, index) => <option key={pacificDayKey(day)} value={index}>{dayLabel(day)}</option>)}
              </select>
            </label>
            <label className="grid gap-1 text-xs text-slate-400">
              Start (PT)
              <input
                type="time"
                value={moveDraft.time}
                onChange={(e) => setMoveDraft((prev) => ({ ...prev, time: e.target.value }))}
                className="rounded-2xl bg-slate-800 border border-slate-600 px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-teal-500"
              />
            </label>
            <div className="flex gap-2">
              <button type="submit" className="rounded-2xl bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-500 transition">Move job</button>
              <button type="button" onClick={closeMove} className="rounded-2xl border border-slate-600 px-4 py-2 text-sm text-slate-200 hover:bg-slate-700 transition">Cancel</button>
            </div>
            {moveError && <p className="text-sm text-red-300 sm:col-span-2 xl:col-span-5">{moveError}</p>}
          </form>
        )}

        {boardError && (
          <div ref={errorRef} className="rounded-3xl border border-red-700 bg-red-900/20 p-4 text-sm text-red-100">{boardError}</div>
        )}

        <div className={`grid gap-4 ${showGrid ? 'xl:grid-cols-[minmax(0,1fr)_260px]' : ''}`}>
          {showGrid && (
          <div className="overflow-x-auto rounded-3xl border border-slate-700 bg-slate-900/70">
            <div style={{ minWidth: 140 + 40 + 7 * 130 }}>
              <div className="grid text-xs text-slate-400" style={{ gridTemplateColumns: GRID_COLUMNS }}>
                <div className="p-2" />
                <div />
                {days.map((day) => (
                  <div key={pacificDayKey(day)} className={`p-2 border-l border-slate-700 text-center ${pacificDayKey(day) === today ? 'text-teal-300 font-semibold' : ''}`}>
                    {dayLabel(day)}
                  </div>
                ))}
              </div>

              {rows.map((row) => (
                <div key={row.key} className="grid border-t border-slate-700" style={{ gridTemplateColumns: GRID_COLUMNS }}>
                  <div className="sticky left-0 z-10 bg-slate-900 p-2 flex items-start">
                    {row.tech
                      ? <TechNameWithPhoto job={{ assignedTechEmail: row.tech.email, assignedTechName: row.tech.name }} techs={techs} />
                      : <span className="text-sm text-slate-400">Unassigned</span>}
                  </div>
                  <div className="relative text-[10px] text-slate-500" style={{ height: GRID_HEIGHT }} aria-hidden="true">
                    {HOURS.map((hour) => (
                      <span
                        key={hour}
                        className={`absolute right-1 ${hour === 0 ? '' : '-translate-y-1/2'}`}
                        style={{ top: (hour * 60 - BOARD_START_MINUTE) * PX_PER_MINUTE }}
                      >
                        {hourLabel(hour)}
                      </span>
                    ))}
                  </div>
                  {days.map((day) => (
                    <DayCell
                      key={pacificDayKey(day)}
                      rowKey={row.key}
                      day={day}
                      enabled={row.key !== UNASSIGNED}
                      className="relative border-l border-slate-700"
                      style={{ height: GRID_HEIGHT, backgroundImage: HOUR_LINES }}
                    >
                      {scheduled
                        .filter((item) => item.rowKey === row.key)
                        .map((item) => ({ ...item, place: getDayPlacement(item.win, day) }))
                        .filter((item) => item.place)
                        .map(({ job, win, place, conflicted }) => (
                          <JobCard
                            key={`${job.id}-${pacificDayKey(day)}`}
                            dragId={`${job.id}|${pacificDayKey(day)}`}
                            job={job}
                            movable={isJobMovable(job)}
                            onOpen={() => openMove(job)}
                            className={`absolute left-1 right-1 overflow-hidden rounded-xl border px-2 py-1 text-xs ${conflicted ? 'border-red-500 bg-red-950/60' : 'border-teal-600 bg-teal-950/60'}`}
                            style={{ top: place.top, height: Math.max(place.height, MIN_BLOCK_PX) }}
                          >
                            <div className="font-semibold text-white truncate">{job.client || 'Job'}</div>
                            <div className="text-slate-300 truncate">{job.task}</div>
                            <div className="text-slate-400 truncate">{timeLabel(win.start)}–{timeLabel(win.end)}</div>
                          </JobCard>
                        ))}
                    </DayCell>
                  ))}
                </div>
              ))}
            </div>
          </div>
          )}

          <aside className="order-first xl:order-none rounded-3xl border border-slate-700 bg-slate-900/70 p-4">
            <h3 className="text-sm font-semibold text-white">Unscheduled assigned jobs</h3>
            <p className="text-xs text-slate-400 mt-1 mb-3">Drag a job onto a tech's day, or choose Move, to set its time.</p>
            {tray.length === 0 ? (
              <p className="text-sm text-slate-500">Nothing waiting.</p>
            ) : (
              <div className="grid gap-2">
                {tray.map((job) => {
                  const movable = isJobMovable(job);
                  return (
                    <JobCard
                      key={job.id}
                      dragId={`${job.id}|tray`}
                      job={job}
                      movable={movable}
                      className="rounded-2xl border border-slate-600 bg-slate-800 p-3 text-xs"
                    >
                      <div className="font-semibold text-white truncate">{job.client || 'Job'}</div>
                      <div className="text-slate-300 truncate">{job.task}</div>
                      <div className="text-slate-400 truncate">{job.assignedTechName}</div>
                      <button
                        type="button"
                        disabled={!movable}
                        onClick={() => openMove(job)}
                        className="mt-2 rounded-xl border border-slate-600 px-3 py-1 text-xs text-slate-200 hover:bg-slate-700 transition disabled:opacity-50"
                      >
                        Move
                      </button>
                    </JobCard>
                  );
                })}
              </div>
            )}
          </aside>
        </div>
      </section>

      <DragOverlay dropAnimation={null}>
        {draggingJob && (
          <div className="w-48 rounded-xl border border-teal-400 bg-teal-950 px-2 py-1 text-xs shadow-lg">
            <div className="font-semibold text-white truncate">{draggingJob.client || 'Job'}</div>
            <div className="text-slate-300 truncate">{draggingJob.task}</div>
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}
