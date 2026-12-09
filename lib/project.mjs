import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {probe, readJSON, writeJSON, run, execute, projectsDir, outputDir, root} from './common.mjs';

const finite = (value, minimum, maximum) => typeof value === 'number' && Number.isFinite(value) && value >= minimum && value <= maximum;
// square (1:1) is the default: X, LinkedIn and Instagram show it big on a phone and on a computer, and a desktop
// recording fits whole, so it still looks like a desktop. vertical (9:16) is for Shorts, Reels and TikTok, portrait
// (4:5) fills a phone's feed, landscape (16:9) is for YouTube.
export const presets = {square: [1080, 1080], vertical: [1080, 1920], portrait: [1080, 1350], landscape: [1920, 1080]};
// Wallpapers behind the recording (any CSS background works too: edit --background '<css>').
export const backgrounds = {
  aurora: 'radial-gradient(60% 80% at 15% 20%, #6d4aff 0%, transparent 60%), radial-gradient(55% 70% at 85% 85%, #13c2b4 0%, transparent 60%), radial-gradient(50% 60% at 80% 10%, #ff5fa2 0%, transparent 55%), #0f1226',
  sunset: 'radial-gradient(70% 90% at 10% 100%, #ff7a3d 0%, transparent 60%), radial-gradient(60% 80% at 90% 0%, #a43dff 0%, transparent 60%), linear-gradient(135deg, #ff4f7b, #4b1d8f)',
  ocean: 'radial-gradient(60% 80% at 20% 0%, #3ac7ff 0%, transparent 60%), radial-gradient(60% 80% at 100% 100%, #2b4cff 0%, transparent 60%), linear-gradient(160deg, #0a2a5c, #06142e)',
  meadow: 'radial-gradient(60% 80% at 0% 0%, #b6f36a 0%, transparent 60%), radial-gradient(60% 80% at 100% 100%, #1fa37a 0%, transparent 60%), linear-gradient(135deg, #2f8f5b, #0f3d3a)',
  graphite: 'radial-gradient(80% 80% at 50% 0%, #3a3f4b 0%, transparent 70%), linear-gradient(180deg, #1c1f26, #0d0f13)',
  midnight: '#141829',
  peach: 'radial-gradient(70% 90% at 0% 0%, #ffd3a5 0%, transparent 60%), radial-gradient(70% 90% at 100% 100%, #fd6585 0%, transparent 60%), linear-gradient(135deg, #ffb199, #ff6f91)',
  lavender: 'radial-gradient(60% 80% at 20% 10%, #e0c3fc 0%, transparent 60%), radial-gradient(60% 80% at 90% 90%, #8ec5fc 0%, transparent 60%), linear-gradient(135deg, #c2b5f5, #9fb8f7)',
  dusk: 'radial-gradient(60% 80% at 80% 10%, #ff9a5a 0%, transparent 55%), radial-gradient(70% 90% at 10% 90%, #4e2a84 0%, transparent 65%), linear-gradient(180deg, #2b1846, #11091f)',
  forest: 'radial-gradient(60% 80% at 15% 15%, #4f8a4b 0%, transparent 60%), radial-gradient(60% 80% at 85% 90%, #1d4d3a 0%, transparent 60%), linear-gradient(160deg, #183526, #0a1712)',
  candy: 'radial-gradient(55% 70% at 10% 20%, #ff9ad5 0%, transparent 60%), radial-gradient(55% 70% at 90% 30%, #9be7ff 0%, transparent 60%), radial-gradient(60% 70% at 50% 100%, #fff59b 0%, transparent 60%), #f6d8ff',
  sand: 'radial-gradient(70% 90% at 0% 100%, #e8c99b 0%, transparent 60%), radial-gradient(60% 80% at 100% 0%, #f5e6cc 0%, transparent 60%), linear-gradient(135deg, #efd9b4, #d6b48a)',
  arctic: 'radial-gradient(60% 80% at 20% 0%, #ffffff 0%, transparent 60%), radial-gradient(60% 80% at 100% 100%, #a8d8f0 0%, transparent 60%), linear-gradient(160deg, #e6f3fb, #b9d9ee)',
  ember: 'radial-gradient(60% 80% at 50% 110%, #ff5a1f 0%, transparent 60%), radial-gradient(50% 70% at 90% 0%, #b3122e 0%, transparent 60%), linear-gradient(180deg, #2a0a0a, #120404)',
};
// Videos are square: watched on a phone or a computer, recorded on a desktop (render/parts.jsx fits it whole).
// Another shape is one edit away (--preset); in a tall one a wide screen shows in a window that follows the action.
export const exportSize = () => ({width: presets.square[0], height: presets.square[1]});
// Background none: the video takes the recording's own shape (no black bars), its longest side 1080–1920 so it
// stays sharp (a small region is scaled up, a 5K screen down). Worked out at render, the project keeps its size.
export function videoSize(project) {
  if (project.style.background !== 'none') return project.export;
  const scale = Math.min(1920, Math.max(1080, project.width, project.height)) / Math.max(project.width, project.height);
  return {...project.export, width: 2 * Math.round(project.width * scale / 2), height: 2 * Math.round(project.height * scale / 2)};
}
// The space around the recording in the video, in its pixels (screenshots: lib/shot.mjs).
export const paddings = {small: 32, medium: 64, large: 128};
export const defaultStyle = () => ({background: backgrounds.aurora, padding: paddings.medium, radius: 20, shadow: true, cursorSize: 32, clickColor: '#8b9dff'});

export function validate(project) {
  if (project.version !== 1 || typeof project.source !== 'string') throw new Error('Expected a version 1 project with a source video');
  if (!finite(project.duration, 0.01, 86400)) throw new Error('Project duration must be 0.01–86400 seconds');
  if (![project.width, project.height].every(value => Number.isInteger(value) && value >= 2 && value <= 16384)) throw new Error('Invalid source dimensions');
  if (!Array.isArray(project.clips) || !project.clips.length) throw new Error('At least one clip is required');
  for (const clip of project.clips) {
    if (!finite(clip.start, 0, project.duration) || !finite(clip.end, clip.start + 0.001, project.duration + 0.05)) throw new Error('Clip times must be within the source duration and end after start');
  }
  // Playback speed: the whole video (speed) or one kept part (a clip's speed, which wins).
  for (const item of [project, ...project.clips]) if ('speed' in item && !finite(item.speed, 0.5, 4)) throw new Error('Speed must be 0.5–4 (1 = as recorded)');
  for (const zoom of project.zooms || []) {
    if (!finite(zoom.start, 0, project.duration) || !finite(zoom.end, zoom.start + 0.01, project.duration + 0.05) || !finite(zoom.x, 0, 1) || !finite(zoom.y, 0, 1) || !finite(zoom.scale, 1, 5)) throw new Error('Invalid zoom: use source times, normalized x/y and scale 1–5');
  }
  const output = project.export;
  if (!output || ![24, 30, 60].includes(output.fps) || ![output.width, output.height].every(value => Number.isInteger(value) && value >= 240 && value <= 7680 && value % 2 === 0)) throw new Error('Export requires even dimensions (240–7680) and fps 24, 30 or 60');
  const style = project.style;
  if (!style || !finite(style.padding, 0, Math.min(output.width, output.height) / 3) || !finite(style.radius, 0, 200) || !finite(style.cursorSize, 0, 200)) throw new Error('Invalid project style');
  const sound = project.audio || {};
  if ('mic' in sound && 'system' in sound && sound.mic !== sound.system && !sound.stems) throw new Error('This recording has the mic and the Mac sound in one track: they can only be on or off together');
  for (const title of ['intro', 'outro']) {
    if (project[title] && (typeof project[title].text !== 'string' || !finite(project[title].duration, 0.1, 60))) throw new Error(`Invalid ${title}`);
  }
  return project;
}

// A project by id (what stop prints), by path (project JSON or recording mp4), or by --name (newest wins).
export async function findProject(ref, directory = process.cwd()) {
  const exists = file => fs.access(file).then(() => true, () => false);
  const stored = path.join(projectsDir, String(ref), 'recording.project.json');
  if (/^[\w-]+$/.test(ref) && await exists(stored)) return stored;
  const absolute = path.resolve(directory, ref);
  const candidate = absolute.endsWith('.json') ? absolute : absolute.replace(/(\.edited)?\.mp4$/, '.project.json');
  if (await exists(candidate)) return candidate;
  // Older recordings sat side by side as <name>-<id>.project.json.
  const folder = path.dirname(absolute);
  const named = (await fs.readdir(folder).catch(() => [])).filter(name => name.startsWith(`${path.basename(ref)}-`) && name.endsWith('.project.json')).sort();
  if (named.length) return path.join(folder, named.at(-1));
  const found = [];
  for (const id of await fs.readdir(projectsDir).catch(() => [])) {
    const project = await readJSON(path.join(projectsDir, id, 'recording.project.json')).catch(() => null);
    if (project?.name === ref) found.push([project.created || 0, path.join(projectsDir, id, 'recording.project.json')]);
  }
  if (!found.length) throw new Error(`Recording not found: ${ref} (use the project id, the --name you recorded with, or a .project.json path)`);
  return found.sort((first, second) => first[0] - second[0]).at(-1)[1];
}

// A stored project's folder, refusing one that is still recording (its worker writes there).
export async function storedProject(id) {
  const folder = path.join(projectsDir, String(id));
  if (!/^[\w-]+$/.test(id) || !await fs.access(folder).then(() => true, () => false)) throw new Error(`No project ${id}`);
  const session = await readJSON(path.join(folder, 'session.json')).catch(() => null);
  if (['starting', 'recording', 'paused', 'finalizing'].includes(session?.state)) throw new Error(`Project ${id} is still recording: stop it first`);
  return folder;
}

// The finished video's report: a recording's render or a film's.
async function finished(folder) {
  for (const name of ['recording.render.json', 'film.render.json']) {
    const report = await readJSON(path.join(folder, name)).catch(() => null);
    if (report) return [path.join(folder, name), report];
  }
  return [];
}

// A project is a video: a recording (recording.project.json) or a film of scenes (film.json).
// By id, by name (newest wins) or by path; a film.json anywhere still works (films made before films were projects).
export async function openProject(ref) {
  ref = String(ref || '');
  if (!ref) throw new Error('Give a project id (ciak project list)');
  const exists = file => fs.access(file).then(() => true, () => false);
  const film = file => ({kind: 'film', file, folder: path.dirname(file), id: path.dirname(file).startsWith(projectsDir + path.sep) ? path.basename(path.dirname(file)) : null});
  if (/\.json$/.test(ref) && !ref.endsWith('.project.json') && await exists(path.resolve(ref))) return film(path.resolve(ref));
  if (/^[\w-]+$/.test(ref) && await exists(path.join(projectsDir, ref, 'film.json'))) return film(path.join(projectsDir, ref, 'film.json'));
  const named = (await listProjects()).filter(item => item.kind === 'film' && item.name === ref);
  if (named.length) return film(named[0].file);
  const file = await findProject(ref);
  return {kind: 'recording', file, folder: path.dirname(file), id: path.dirname(file).startsWith(projectsDir + path.sep) ? path.basename(path.dirname(file)) : null};
}

export async function describeProject(id) {
  const folder = path.join(projectsDir, id);
  const [config, project, report] = await Promise.all([readJSON(path.join(folder, 'config.json')).catch(() => null),
    readJSON(path.join(folder, 'recording.project.json')).catch(() => null), finished(folder).then(([, report]) => report)]);
  const kind = await fs.access(path.join(folder, 'film.json')).then(() => 'film', () => project ? 'recording' : null);
  if (!kind) return null;
  const video = report && await fs.access(report.output).then(() => report.output, () => null);
  return {id, kind, name: project?.name || config?.name || id, created: new Date(config?.created || project?.created || (await fs.stat(folder)).birthtimeMs).toISOString(),
    file: path.join(folder, kind === 'film' ? 'film.json' : 'recording.project.json'), ...(project && {seconds: +project.duration.toFixed(1)}), video};
}

export async function listProjects() {
  const ids = (await fs.readdir(projectsDir).catch(() => [])).filter(name => /^[\w-]+$/.test(name));
  return (await Promise.all(ids.map(id => describeProject(id).catch(() => null)))).filter(Boolean).sort((first, second) => second.created.localeCompare(first.created));
}

// A new film: a project whose film.json the agent writes. --with puts recordings in as its first scenes.
export async function newFilm(name, recordings = []) {
  name = String(name || '').trim();
  if (!name || name.length > 80 || /[/\\:]/.test(name)) throw new Error('Usage: ciak project new <name> [--with <recording id>,<id>…]');
  const scenes = [{type: 'title', title: name}];
  for (const ref of recordings) scenes.push({type: 'recording', recording: (await openProject(ref)).id || ref});
  const id = randomUUID().slice(0, 8), folder = path.join(projectsDir, id);
  await writeJSON(path.join(folder, 'config.json'), {id, name, created: Date.now()});
  await writeJSON(path.join(folder, 'film.json'), {$schema: path.join(root, 'lib/film.schema.json'), scenes});
  return {id, film: path.join(folder, 'film.json'), next: 'Write the scenes in film.json (ciak project schema), then: ciak project preview ' + id};
}

// A film project's finished video goes where recordings' do: ~/Documents/ciak/<name>-<id>.mp4 (a clone, no extra space).
export async function publishFilm(id, report) {
  const {name} = await describeProject(id);
  const output = path.join(outputDir, `${name}-${id}.mp4`);
  await fs.mkdir(outputDir, {recursive: true});
  await fs.rm(output, {force: true});
  await fs.copyFile(report.output, output, fs.constants.COPYFILE_FICLONE);
  await writeJSON(path.join(projectsDir, id, 'film.render.json'), {...report, output, film: report.output});
  return {...report, output};
}

// Renames the project and its finished video (<name>-<id>.mp4), so both keep matching.
export async function renameProject(id, name) {
  name = String(name || '').trim();
  if (!name || name.length > 80 || /[/\\:]/.test(name)) throw new Error('Give a name of up to 80 characters, without / \\ or :');
  const folder = await storedProject(id);
  for (const file of ['recording.project.json', 'config.json']) {
    const data = await readJSON(path.join(folder, file)).catch(() => null);
    if (data) await writeJSON(path.join(folder, file), {...data, name});
  }
  const [reportFile, report] = await finished(folder);
  if (report && path.basename(report.output).endsWith(`-${id}.mp4`) && await fs.access(report.output).then(() => true, () => false)) {
    const output = path.join(path.dirname(report.output), `${name}-${id}.mp4`);
    await fs.rename(report.output, output);
    await writeJSON(reportFile, {...report, output});
  }
  return {id, name};
}

// Moves the project folder and its finished video to the Trash (recoverable), never a hard delete.
export async function removeProject(id) {
  const folder = await storedProject(id);
  const [, report] = await finished(folder);
  const files = [folder];
  if (report && await fs.access(report.output).then(() => true, () => false)) files.push(report.output);
  await run('trash', files);
  return {removed: id, trashed: files};
}

export async function loadProject(file) {
  const absolute = path.resolve(file);
  return {file: absolute, directory: path.dirname(absolute), project: validate(await readJSON(absolute))};
}

export async function createProject(source, destination) {
  source = path.resolve(source);
  const metadata = await probe(source);
  const video = metadata.streams.find(stream => stream.codec_type === 'video');
  if (!video) throw new Error('Source has no video');
  destination = path.resolve(destination || source.replace(/\.[^.]+$/, '.project.json'));
  const base = source.replace(/\.[^.]+$/, '');
  const exists = async file => fs.access(file).then(() => true, () => false);
  const duration = Number(metadata.format.duration);
  const [numerator, denominator] = video.r_frame_rate.split('/').map(Number);
  const fps = [24, 30, 60].find(value => Math.abs(value - numerator / denominator) < 1) || 30;
  const project = {
    version: 1, source: path.relative(path.dirname(destination), source), duration, width: video.width, height: video.height, fps,
    clips: [{start: 0, end: duration}], zooms: [], markers: [],
    cursor: await exists(`${base}.cursor.jsonl`) ? path.relative(path.dirname(destination), `${base}.cursor.jsonl`) : null,
    cursorBaked: true, transcript: await exists(`${base}.json`) ? path.relative(path.dirname(destination), `${base}.json`) : null,
    style: defaultStyle(),
    audio: {normalize: true, clicks: true}, captions: {enabled: true}, export: {...exportSize(video.width, video.height), fps}, webcam: null,
  };
  await fs.access(destination).then(() => { throw new Error(`Project already exists: ${destination}`); }, () => {});
  await writeJSON(destination, validate(project));
  return {project: destination};
}

export function removeInterval(clips, start, end) {
  return clips.flatMap(clip => {
    if (end <= clip.start || start >= clip.end) return [clip];
    return [{...clip, start: clip.start, end: Math.min(start, clip.end)}, {...clip, start: Math.max(end, clip.start), end: clip.end}].filter(item => item.end - item.start >= 0.04);
  });
}

// Intervals ffmpeg reports as <kind>_start/<kind>_end (silencedetect, freezedetect).
async function detect(source, filter, kind, duration) {
  const {stderr} = await execute('ffmpeg', ['-hide_banner', '-i', source, ...filter, '-f', 'null', '-'], {maxBuffer: 16 * 1024 * 1024});
  const intervals = [];
  for (const [, edge, time] of stderr.matchAll(new RegExp(`${kind}_(start|end): ([\\d.]+)`, 'g'))) {
    if (edge === 'start') intervals.push([Number(time), duration]); else if (intervals.length) intervals.at(-1)[1] = Number(time);
  }
  return intervals;
}

export function intersect(first, second) {
  return first.flatMap(([a, b]) => second.map(([c, d]) => [Math.max(a, c), Math.min(b, d)])).filter(([start, end]) => end > start);
}

export async function cursorEvents(project, directory) {
  if (!project.cursor) return [];
  return (await fs.readFile(path.resolve(directory, project.cursor), 'utf8')).split('\n').filter(Boolean).map(JSON.parse).filter(event => finite(event.t, 0, project.duration + 1) && Number.isFinite(event.x) && Number.isFinite(event.y)).sort((first, second) => first.t - second.t);
}

export async function editProject(file, args) {
  const {directory, project} = await loadProject(file);
  for (let index = 0; index < args.length; index++) {
    const option = args[index];
    if (option === '--auto-zoom') {
      const events = [...(await cursorEvents(project, directory)).filter(event => event.type === 'click' && event.visible !== false), ...(project.markers || []).filter(marker => Number.isFinite(marker.x))].sort((first, second) => first.t - second.t);
      const zooms = [];
      // A gentle zoom (≤ 1.3x, a recorded pixel ≤ 1.5 video pixels): 1.7x felt like being shoved into the screen.
      const bare = project.style.background === 'none', size = videoSize(project);
      const [width, height] = [size.width, size.height].map(side => side - (bare ? 0 : 2 * project.style.padding));
      const scale = Math.min(1.3, 1.5 / Math.min(2, width / project.width, height / project.height));
      if (scale >= 1.15) for (const event of events) {
        const start = Math.max(0, event.t - 0.35);
        const last = zooms.at(-1);
        if (last && start - last.start < 0.6) continue;
        // Actions under ~2.5 s apart chain: the zoom stays in and pans (no in-out-in jumps); further apart it lets go,
        // so a recording with regular clicks isn't zoomed in from start to end.
        if (last && start < last.end + 0.6) last.end = start;
        zooms.push({start, end: Math.min(project.duration, event.t + 1.6), x: event.x, y: event.y, scale});
      }
      project.zooms = zooms;
    } else if (option === '--cut-silence' || option === '--cut-idle') {
      const source = path.resolve(directory, project.source);
      let gaps = await detect(source, ['-vn', '-af', 'silencedetect=noise=-40dB:d=0.6'], 'silence', project.duration);
      // Idle = the picture is still and nobody talks: agent think-time, waiting for pages.
      if (option === '--cut-idle') {
        gaps = intersect(gaps, await detect(source, ['-an', '-vf', 'scale=640:-2,freezedetect=n=0.001:d=1'], 'freeze', project.duration));
        // Small changes (typing, the cursor drawn later) don't register as motion: keep time around any activity.
        const activity = [...await cursorEvents(project, directory), ...(project.markers || [])].map(event => event.t);
        gaps = gaps.flatMap(([start, end]) => activity.reduce((pieces, t) => removeInterval(pieces, t - 0.6, t + 1), [{start, end}]).map(piece => [piece.start, piece.end]));
      }
      // Idle cuts keep 1.2 s after the picture settles (the viewer must see the result of an
      // action) and only remove a second or more (shorter cuts read as glitches).
      const [after, before, least] = option === '--cut-idle' ? [1.2, 0.4, 1] : [0.3, 0.3, 0];
      for (const [start, end] of gaps) if (end - start - after - before > least) project.clips = removeInterval(project.clips, start + after, end - before);
    } else if (option === '--reset') {
      project.clips = [{start: 0, end: project.duration}];
      project.zooms = [];
    } else if (option === '--preset') {
      const preset = presets[args[++index]];
      if (!preset) throw new Error(`Preset must be ${Object.keys(presets).join(', ')}`);
      [project.export.width, project.export.height] = preset;
    } else if (option === '--background') {
      const value = args[++index];
      if (!value) throw new Error(`Background must be auto, none, one of ${Object.keys(backgrounds).join(', ')} or a CSS background`);
      // auto: the wallpaper that stands out most from the recording (lib/shot.mjs, as for screenshots).
      // none: the bare recording, edge to edge with square corners (lib/render.mjs); the padding is kept for later.
      const name = value === 'auto' ? await (await import('./shot.mjs')).chooseBackground('auto', path.resolve(directory, project.source)) : value;
      project.style.background = backgrounds[name] || name;
    } else if (option === '--padding') {
      const value = args[++index];
      project.style.padding = paddings[value] ?? Number(value);
      if (!finite(project.style.padding, 0, 360)) throw new Error('--padding takes small, medium, large or pixels (0–360)');
    } else if (option === '--transcript') project.transcript = path.relative(directory, path.resolve(args[++index]));
    else if (option === '--cut') {
      const [start, end] = (args[++index] || '').split(',').map(Number);
      if (!finite(start, 0, project.duration) || !finite(end, start + 0.001, project.duration)) throw new Error('Cut must be start,end in source seconds');
      project.clips = removeInterval(project.clips, start, end);
    } else if (option === '--restore') {
      // The opposite of --cut: the part's cut-out pieces come back; touching parts of the same speed join again.
      const [start, end] = (args[++index] || '').split(',').map(Number);
      if (!finite(start, 0, project.duration) || !finite(end, start + 0.001, project.duration + 0.05)) throw new Error('Restore must be start,end in source seconds');
      const missing = project.clips.reduce((pieces, clip) => removeInterval(pieces, clip.start, clip.end), [{start, end: Math.min(end, project.duration)}]);
      project.clips = [...project.clips, ...missing].sort((first, second) => first.start - second.start).reduce((clips, clip) => {
        const last = clips.at(-1);
        if (last && clip.start - last.end < 0.001 && last.speed === clip.speed) last.end = Math.max(last.end, clip.end); else clips.push({...clip});
        return clips;
      }, []);
    } else if (['--mic', '--system-audio', '--webcam'].includes(option)) {
      // What the recording had can be left out of the video and put back: on | off.
      const value = args[++index];
      if (!['on', 'off'].includes(value)) throw new Error(`${option} takes on or off`);
      const kind = {'--mic': 'mic', '--system-audio': 'system'}[option];
      if (kind ? !(kind in (project.audio || {})) : !project.webcam) throw new Error(`This recording has no ${{mic: 'microphone', system: 'Mac sound'}[kind] || 'webcam'}`);
      if (kind) project.audio[kind] = value === 'on'; else project.webcam.enabled = value === 'on';
    } else if (option === '--camera') {
      // The camera bubble's look: round (a circle) or a rounded rectangle, size (share of the width), corner.
      if (!project.webcam) throw new Error('This recording has no webcam');
      for (const pair of (args[++index] || '').split(',')) {
        const [key, value] = pair.split('=');
        if (key === 'round' && ['on', 'off'].includes(value)) project.webcam.round = value === 'on';
        else if (key === 'size' && finite(Number(value), 0.1, 0.45)) project.webcam.size = Number(value);
        else if (key === 'position' && ['bottom-right', 'bottom-left', 'top-right', 'top-left'].includes(value)) project.webcam.position = value;
        else throw new Error('--camera takes round=on|off, size=0.1–0.45, position=bottom-right|bottom-left|top-right|top-left (comma separated)');
      }
    } else if (option === '--speed') {
      // --speed 1.5: the whole video; --speed 2,10,25: source seconds 10–25 only (that part's clips are split there).
      const [speed, start, end] = (args[++index] || '').split(',').map(Number);
      if (!finite(speed, 0.5, 4)) throw new Error('--speed takes 0.5–4, optionally with a range: --speed 2,start,end (source seconds)');
      if (start === undefined) { project.speed = speed; for (const clip of project.clips) delete clip.speed; }
      else {
        if (!finite(start, 0, project.duration) || !finite(end, start + 0.04, project.duration + 0.05)) throw new Error('--speed range must be start,end in source seconds');
        project.clips = project.clips.flatMap(clip => [[clip.start, Math.min(start, clip.end)], [Math.max(start, clip.start), Math.min(end, clip.end)], [Math.max(end, clip.start), clip.end]]
          .map(([from, to], part) => ({...clip, start: from, end: to, ...(part === 1 && {speed})})).filter(item => item.end - item.start >= 0.04));
      }
    } else if (option === '--keys') {
      const value = args[++index];
      if (!['on', 'off'].includes(value)) throw new Error('--keys takes on or off');
      project.audio = {...project.audio, keys: value === 'on'};
    } else if (option === '--clicks' || option === '--zooms') {
      const value = args[++index];
      if (!['on', 'off'].includes(value)) throw new Error(`${option} takes on or off`);
      if (option === '--clicks') project.audio = {...project.audio, clicks: value === 'on'};
      else if (value === 'off') project.zooms = [];
      else args.splice(index + 1, 0, '--auto-zoom');  // on = the automatic zooms again
    } else throw new Error(`Unknown edit option: ${option}`);
  }
  validate(project);
  await writeJSON(path.resolve(file), project);
  return {project: path.resolve(file), clips: project.clips.length, zooms: project.zooms.length};
}
