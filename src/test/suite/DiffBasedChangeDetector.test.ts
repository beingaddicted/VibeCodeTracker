import { expect } from 'chai';
import { DiffBasedChangeDetector } from '../../modules/DiffBasedChangeDetector';

describe('DiffBasedChangeDetector', () => {
    let detector: DiffBasedChangeDetector;

    beforeEach(() => {
        detector = new DiffBasedChangeDetector({
            completeRewriteThreshold: 0.6,
            ignoreWhitespace: true,
            useWordDiffing: false,
            ignoreCase: false
        });
    });

    describe('analyzeDiff', () => {
        it('should detect simple line additions', () => {
            const original = 'line 1\nline 2\nline 3';
            const modified = 'line 1\nline 2\nline 3\nnew line 4';

            const result = detector.analyzeDiff(original, modified);

            expect(result.actualLinesAdded).to.equal(1);
            expect(result.actualLinesRemoved).to.equal(0);
            expect(result.isCompleteRewrite).to.be.false;
        });

        it('should detect simple line removals', () => {
            const original = 'line 1\nline 2\nline 3\nline 4';
            const modified = 'line 1\nline 2\nline 4';

            const result = detector.analyzeDiff(original, modified);

            expect(result.actualLinesAdded).to.equal(0);
            expect(result.actualLinesRemoved).to.equal(1);
            expect(result.isCompleteRewrite).to.be.false;
        });

        it('should detect complete rewrites', () => {
            const original = 'old line 1\nold line 2\nold line 3';
            const modified = 'new line 1\nnew line 2\nnew line 3\nnew line 4\nnew line 5';

            const result = detector.analyzeDiff(original, modified);

            expect(result.isCompleteRewrite).to.be.true;
            expect(result.changeRatio).to.be.greaterThan(0.6);
        });

        it('should provide correct counting recommendation for small changes', () => {
            const original = 'line 1\nline 2\nline 3\nline 4\nline 5';
            const modified = 'line 1\nmodified line 2\nline 3\nline 4\nline 5';

            const result = detector.analyzeDiff(original, modified);

            expect(detector.shouldUseDiffBasedCounting(result)).to.be.false;
        });

        it('should provide correct counting recommendation for large changes', () => {
            const original = 'line 1\nline 2\nline 3';
            const modified = 'completely\ndifferent\ncontent\nwith\nmore\nlines';

            const result = detector.analyzeDiff(original, modified);

            expect(detector.shouldUseDiffBasedCounting(result)).to.be.true;
        });
    });

    describe('getDiffSummary', () => {
        it('should provide human-readable summary', () => {
            const original = 'line 1\nline 2\nline 3';
            const modified = 'line 1\nnew line 2\nline 3\nextra line';

            const result = detector.analyzeDiff(original, modified);
            const summary = detector.getDiffSummary(result);

            expect(summary).to.include('+1 added');
            expect(summary).to.include('-1 removed');
        });
    });

    describe('Edge cases', () => {
        it('should handle empty content', () => {
            const result = detector.analyzeDiff('', 'new content');

            expect(result.actualLinesAdded).to.equal(1);
            expect(result.actualLinesRemoved).to.equal(0);
        });

        it('should handle single character changes', () => {
            const original = 'hello world';
            const modified = 'hello world!';

            const result = detector.analyzeDiff(original, modified);

            expect(result.isCompleteRewrite).to.be.false;
        });

        it('should handle identical content', () => {
            const content = 'line 1\nline 2\nline 3';
            const result = detector.analyzeDiff(content, content);

            expect(result.actualLinesAdded).to.equal(0);
            expect(result.actualLinesRemoved).to.equal(0);
            expect(result.totalActualChanges).to.equal(0);
            expect(result.isCompleteRewrite).to.be.false;
        });
    });

    describe('Configuration', () => {
        it('should respect custom rewrite threshold', () => {
            const customDetector = new DiffBasedChangeDetector({
                completeRewriteThreshold: 0.3,
                ignoreWhitespace: true,
                useWordDiffing: false
            });

            const original = 'line 1\nline 2\nline 3';
            const modified = 'new 1\nnew 2\nline 3';

            const result = customDetector.analyzeDiff(original, modified);

            expect(result.isCompleteRewrite).to.be.true;
        });

        it('should allow configuration updates', () => {
            detector.updateConfig({ completeRewriteThreshold: 0.8 });
            
            const original = 'line 1\nline 2\nline 3';
            const modified = 'new 1\nnew 2\nnew 3';

            const result = detector.analyzeDiff(original, modified);

            expect(result.isCompleteRewrite).to.be.false;
        });
    });
});
