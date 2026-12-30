import { useSettings } from '../store/settings';
import { usePlayer } from '../services/player';
import { useAdhkarAudio } from '../services/adhkarAudio';
import { useAwakeFor, useKeepAwake } from '../services/device';

/**
 * Keeps the phone from locking while the app is open, and while it recites aloud, each for the time
 * chosen in the settings. (The recitation check keeps the screen on by itself while it listens.)
 */
export function ScreenAwake() {
  const { awakeOpen, awakeOpenMinutes, awakeAudio, awakeAudioMinutes } = useSettings();
  // "loading" is the moment between two ayahs
  const quran = usePlayer((s) => s.status === 'playing' || s.status === 'loading');
  const adhkar = useAdhkarAudio((s) => s.status === 'playing');
  const reciting = quran || adhkar;
  // the open-app time starts again when a recitation starts or ends: the screen does not go off with its last word
  const open = useAwakeFor(awakeOpen, awakeOpenMinutes, reciting);
  const audio = useAwakeFor(awakeAudio && reciting, awakeAudioMinutes);
  useKeepAwake(open || audio);
  return null;
}
