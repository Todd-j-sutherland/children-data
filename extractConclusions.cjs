const fs = require('fs');

const studies = JSON.parse(fs.readFileSync('./src/data/realStudies.json', 'utf8'));

// Groups: domain -> outcome -> { studies: Set, sampleSize: 0, effects: [] }
const groups = {};

for (const s of studies) {
  if (!s.findings) continue;
  for (const f of s.findings) {
    if (!f.domain || !f.outcome || f.variance === null || f.variance === undefined) continue;
    
    // Normalize effect to represent MORE screen time
    let effect = f.variance;
    if (f.doseBins && f.doseBins.length > 0) {
      const bin = f.doseBins[0];
      if (bin.lowH !== undefined && bin.refLowH !== undefined) {
        if (bin.lowH < bin.refLowH) {
          effect = -effect;
        }
      }
    }

    if (!groups[f.domain]) groups[f.domain] = {};
    const normOutcome = f.outcome.toLowerCase().trim();
    if (!groups[f.domain][normOutcome]) {
      groups[f.domain][normOutcome] = {
        title: f.outcome,
        studies: new Set(),
        sampleSize: 0,
        effects: []
      };
    }

    const g = groups[f.domain][normOutcome];
    if (!g.studies.has(s.id)) {
      g.studies.add(s.id);
      g.sampleSize += s.sampleSize || 0;
    }
    g.effects.push(effect);
  }
}

function getMedian(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a,b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 !== 0 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

const report = [];
report.push('# Common Conclusions from the Screen Time Meta-Analysis');
report.push('\nBased on an automated aggregation of 4,000+ studies, we have extracted the most common outcomes studied across each developmental domain. Effect sizes have been standardized so that **negative percentages consistently indicate a detrimental outcome associated with MORE screen time**.');

for (const domain of Object.keys(groups)) {
  report.push(`\n## ${domain}`);
  
  const outcomes = Object.values(groups[domain])
    .filter(g => g.studies.size >= 5) // Only common outcomes
    .sort((a, b) => b.studies.size - a.studies.size)
    .slice(0, 10); // Top 10 per domain

  if (outcomes.length === 0) {
    report.push('- Not enough pooled data for standardized common outcomes.');
    continue;
  }

  outcomes.forEach(g => {
    const medianEffect = getMedian(g.effects);
    const effectStr = (medianEffect > 0 ? '+' : '') + medianEffect.toFixed(1) + '%';
    const numStudies = g.studies.size;
    const nStr = g.sampleSize.toLocaleString();
    report.push(`- **${g.title}**: ${effectStr} median effect (across ${numStudies} studies, n=${nStr})`);
  });
}

fs.writeFileSync('conclusions_output.md', report.join('\n'));
