import { stepAt } from '@/entities/review';
import { explore, useExplore } from '@/features/explore';
import { useReview } from '@/features/open-review';
import { plural } from '@/shared/lib';
import { Icon } from '@/shared/ui';
import { usePlayback } from '../model/usePlayback';

/** From base to head, commit by commit. */
export function TimeBar() {
  usePlayback();
  const { time, isPlaying } = useExplore();
  const { base, head, steps, project } = useReview();
  const commits = project?.data.commits ?? [];
  // Until the commits are scanned there are only two states: before and after.
  const count = Math.max(1, steps?.length ?? 0);

  const caption = (): string => {
    if (!project) return '';
    if (commits.length === 0) return 'Нових комітів немає';
    if (steps === null) return 'Рахую стан на кожному коміті…';
    if (time <= 0) return `${base}, до змін`;
    const all = plural(commits.length, 'коміт', 'коміти', 'комітів');
    if (time >= 1) return `Усі зміни гілки: ${all}`;
    const step = steps[stepAt(time, count).index];
    const number = commits.findIndex((commit) => commit.sha === step?.commit) + 1;
    return `Коміт ${number} з ${commits.length}: ${step?.subject ?? ''}`;
  };
  const playTitle = isPlaying ? 'Зупинити' : 'Відтворити';
  const isEmpty = commits.length === 0;
  return (
    <div className="time">
      <span className="grp">
        <button
          className="b sq"
          title="Попередній крок"
          aria-label="Попередній крок"
          disabled={isEmpty || time <= 0}
          onClick={() => explore.step(-1, count)}
        >
          <Icon name="chevron-left" />
        </button>
        <button
          className="b sq"
          title={playTitle}
          aria-label={playTitle}
          disabled={isEmpty}
          onClick={() =>
            useExplore.setState(
              isPlaying
                ? { isPlaying: false }
                : { isPlaying: true, time: 0, selected: null, isPeeking: false, file: null },
            )
          }
        >
          <Icon name={isPlaying ? 'square-fill' : 'play'} />
        </button>
        <button
          className="b sq"
          title="Наступний крок"
          aria-label="Наступний крок"
          disabled={isEmpty || time >= 1}
          onClick={() => explore.step(1, count)}
        >
          <Icon name="chevron-right" />
        </button>
      </span>
      <code className="soft cut end">{base}</code>
      <input
        type="range"
        min={0}
        max={1000}
        value={Math.round(time * 1000)}
        disabled={isEmpty}
        aria-label={`Перехід від ${base} до ${head}`}
        aria-describedby="cap"
        onChange={(event) =>
          useExplore.setState({ isPlaying: false, time: Number(event.target.value) / 1000 })
        }
      />
      <code className="soft cut end">{head}</code>
      <span id="cap" title={caption()}>
        {caption()}
      </span>
    </div>
  );
}
