import { finishWith, read, say, think, withUsage } from '@moonshot-ai/testkit/model';

import { expect, scenario } from '../../support/scenario';

const COMPACTION_CONTINUATION_REMINDER =
  'Context compaction is complete — continue the work that was in progress when it began.';

scenario(
  'recovers a length-truncated compaction when the user continues',
  {
    workspace: { 'notes.txt': 'launch on friday\n' },
    provider: { maxContextSize: 80_000 },
    config: { loopControl: { compaction_trigger_ratio: 0.5 } },
    onlyOn: ['desktop', 'web'],
    reason:
      'Only Desktop and Web offer Continue on a failed turn; in the terminal UI and over ACP a user sends another message instead.',
  },
  async ({ product, model, workspace }) => {
    model.script(say('Ready.'));
    await product.send('Get ready.');
    await product.waitIdle();
    await product.expectReply('Ready.');

    model.expectCacheBreak(
      'without role metadata the compaction request cannot be told apart from a rewritten history',
      { at: 'history' },
    );
    model
      .lane('compaction')
      .script(finishWith('filtered', think('Reasoning without a summary.')))
      .unscripted({
        reply: (request) => {
          if (request.texts('user').some((text) => text.includes('Get ready.'))) {
            return finishWith({ raw: 'length' }, think('Reasoning without producing a summary.'));
          }
          return say(`Recovered summary. Current report contents:\n${request.texts('tool').join('\n')}`);
        },
      });
    model.script(
      withUsage({ input: 160_000, output: 1 }, read('notes.txt')),
      say('Report complete.'),
    );

    await product.send('Prepare the report.');
    await product.expectTool({ name: 'Read', target: 'notes.txt', status: 'done' });
    await product.waitIdle();
    await product.expectError('APIEmptyResponseError');
    await product.continue();
    await product.waitIdle();
    await product.expectReply('Report complete.');

    const requests = model.requests('main');
    expect(requests).toHaveLength(3);
    const resumed = requests.at(-1);
    expect(resumed?.state).toBe('finished');
    expect(
      resumed
        ?.texts('user')
        .some((text) => text.includes('Recovered summary.') && text.includes('launch on friday')),
    ).toBe(true);
    expect(resumed?.userTextsSinceReply).toContain('Prepare the report.');
    expect(resumed?.remindersSinceReply).toContain(COMPACTION_CONTINUATION_REMINDER);
    expect(resumed?.texts('user').some((text) => text.trim() === 'Continue')).toBe(false);
    await workspace.expectFile('notes.txt', 'launch on friday\n');
  },
);
