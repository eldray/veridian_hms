import { describe, expect, it } from 'vitest';
import { parseClaimItHtmlReport } from '../src/modules/insuranceClaim/claimit/ClaimItClient';

describe('CLAIM-it HTML import report', () => {
  it('reads SAVED, WARNING and ERROR outcomes and preserves each validation message', () => {
    const html = `
      <html><body>
        <h1>ClaimIt Import Report</h1>
        <table class="overview">
          <tr><th>Report Date</th><th>Thu 05 Nov 2026 07:00 pm</th></tr>
          <tr><td>Totals</td><td>1</td><td>1</td><td>1</td><td>3</td><td>237.50</td><td>0.00</td></tr>
        </table>
        <table id="outcome-rows">
          <tr class='SAVED' rel='otrow'>
            <td>1</td><td>32688N</td><td class='outcome'>SAVED</td>
            <td class='cost'>93.62</td><td class='cost init'>-</td><td>-</td><td class='details'>-</td>
          </tr>
          <tr class='WARNING' rel='otrow'>
            <td>2</td><td>33085N</td><td class='outcome'>WARNING</td>
            <td class='cost'>506.06</td><td>-</td><td>-</td>
            <td class='details'><ol><li class='WARNING'>Cost of claim may be lower due to the Principal GDRG you selected. <em class='help'>(i)</em><div class='help'>If you are certain of the Principal GDRG, ignore this warning.</div></li></ol></td>
          </tr>
          <tr class='ERROR' rel='otrow'>
            <td>3</td><td>32693N</td><td class='outcome'>ERROR</td>
            <td>-</td><td>0</td><td>-</td>
            <td class='details'><ol><li class='ERROR'>Service Date for Medicine 1 (2026-09-25) must not be earlier than first day of service (2026-10-25)</li></ol></td>
          </tr>
        </table>
      </body></html>`;

    const report = parseClaimItHtmlReport(html);
    expect(report).not.toBeNull();
    expect(report?.passedClaims).toBe(1);
    expect(report?.warnedClaims).toBe(1);
    expect(report?.failedClaims).toBe(1);
    expect(report?.totalCost).toBe(237.5);
    expect(report?.claims?.map((entry) => entry.claim?.claimID)).toEqual(['32688N', '33085N', '32693N']);

    const warning = report?.claims?.[1]?.claim;
    expect(warning?.outcome).toBe('WARNING');
    expect(warning?.warnings?.[0]?.info).toContain('Cost of claim may be lower');
    expect(warning?.warnings?.[0]?.help).toContain('ignore this warning');

    const error = report?.claims?.[2]?.claim;
    expect(error?.outcome).toBe('ERROR');
    expect(error?.errors?.[0]?.info).toContain('Service Date for Medicine 1');
  });

  it('does not mistake an unrelated HTML page for an import report', () => {
    expect(parseClaimItHtmlReport('<html><body>Server error</body></html>')).toBeNull();
  });
});
