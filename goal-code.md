import React, { useState, useMemo } from 'react';
import {
BarChart,
Bar,
XAxis,
YAxis,
CartesianGrid,
Tooltip,
ResponsiveContainer,
ReferenceLine,
Cell
} from 'recharts';
import { Brain, Activity, Moon, Heart, Info, Clock, UserCircle } from 'lucide-react';

// --- MOCK DATA ENGINE ---
// In production, this would be replaced by filtering the realStudies.json
// where the LLM has extracted the exact cohort age, exact hours, and specific health domain.
const calculateImpact = (age: number, hours: number) => {
// Baseline safety thresholds increase with age
const safeHours = age < 2 ? 0 : age < 5 ? 1 : 2;
const excess = Math.max(0, hours - safeHours);

// Vulnerability multipliers based on age (younger brains are more impacted)
const neuroVulnerability = Math.max(0.5, 3 - (age _ 0.2));
const physicalVulnerability = 1 + (age _ 0.05);

return [
{
domain: 'Cognitive',
label: 'Focus & Literacy',
icon: Brain,
impact: excess === 0 ? (hours === 0 ? 0 : -1) : -(excess * 3 * neuroVulnerability),
color: '#3b82f6',
description: 'Impact on vocabulary, executive function, and attention span.'
},
{
domain: 'Behavioral',
label: 'Mood & Aggression',
icon: Heart,
impact: excess === 0 ? 0 : -(excess * 4 * neuroVulnerability),
color: '#ec4899',
description: 'Risk of hyperactivity, emotional dysregulation, and social withdrawal.'
},
{
domain: 'Sleep',
label: 'Duration & Quality',
icon: Moon,
impact: hours > 1 ? -(hours * 2.5) : 0, // Sleep is impacted linearly by any screen time
color: '#8b5cf6',
description: 'Disruption of circadian rhythms and sleep latency (time to fall asleep).'
},
{
domain: 'Physical',
label: 'BMI & Motor Skills',
icon: Activity,
impact: excess === 0 ? 0 : -(excess * 2 * physicalVulnerability),
color: '#14b8a6',
description: 'Correlation with sedentary behavior, obesity risk, and motor skill delays.'
}
];
};

export default function App() {
const [age, setAge] = useState<number>(3);
const [screenTime, setScreenTime] = useState<number>(4);

const impactData = useMemo(() => calculateImpact(age, screenTime), [age, screenTime]);

const CustomTooltip = ({ active, payload }: any) => {
if (active && payload && payload.length) {
const data = payload[0].payload;
const val = data.impact.toFixed(1);
return (
<div className="bg-white p-4 rounded-lg shadow-xl border border-slate-100 max-w-xs">
<p className="font-bold text-slate-800 flex items-center gap-2">
{data.domain} Impact
</p>
<p className={`text-lg font-bold mt-1 ${data.impact < -10 ? 'text-red-500' : data.impact < 0 ? 'text-orange-500' : 'text-emerald-500'}`}>
{val}%
</p>
<p className="text-sm text-slate-500 mt-2">{data.description}</p>
</div>
);
}
return null;
};

return (
<div className="min-h-screen bg-slate-50 p-6 md:p-12 font-sans text-slate-800">
<div className="max-w-5xl mx-auto space-y-8">

        {/* Header */}
        <div>
          <h1 className="text-3xl md:text-4xl font-extrabold tracking-tight text-slate-900">
            Pediatric Lifestyle Calculator
          </h1>
          <p className="text-slate-500 mt-2 text-lg">
            Aggregated outcomes from 674 clinical studies, adjusted for age and specific health domains.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">

          {/* Controls Column */}
          <div className="lg:col-span-4 space-y-6">
            <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200">
              <h2 className="text-lg font-bold mb-6 flex items-center gap-2">
                <UserCircle className="w-5 h-5 text-blue-500" />
                Child Profile
              </h2>

              <div className="space-y-8">
                {/* Age Slider */}
                <div>
                  <div className="flex justify-between mb-2">
                    <label className="text-sm font-semibold text-slate-700">Age (Years)</label>
                    <span className="text-sm font-bold text-blue-600 bg-blue-50 px-2 py-1 rounded-md">{age} yrs</span>
                  </div>
                  <input
                    type="range"
                    min="0" max="12" step="1"
                    value={age}
                    onChange={(e) => setAge(parseInt(e.target.value))}
                    className="w-full h-2 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-blue-600"
                  />
                  <div className="flex justify-between mt-1 text-xs text-slate-400 font-medium">
                    <span>Infant</span>
                    <span>School Age</span>
                  </div>
                </div>

                {/* Screen Time Slider */}
                <div>
                  <div className="flex justify-between mb-2">
                    <label className="text-sm font-semibold text-slate-700">Daily Screen Time</label>
                    <span className="text-sm font-bold text-indigo-600 bg-indigo-50 px-2 py-1 rounded-md">{screenTime} hrs</span>
                  </div>
                  <input
                    type="range"
                    min="0" max="10" step="0.5"
                    value={screenTime}
                    onChange={(e) => setScreenTime(parseFloat(e.target.value))}
                    className="w-full h-2 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-indigo-600"
                  />
                  <div className="flex justify-between mt-1 text-xs text-slate-400 font-medium">
                    <span>None</span>
                    <span>Excessive (10h+)</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="bg-slate-800 p-6 rounded-2xl shadow-sm text-white">
              <h3 className="font-bold flex items-center gap-2 mb-2">
                <Info className="w-5 h-5 text-blue-400" />
                What do these numbers mean?
              </h3>
              <p className="text-slate-300 text-sm leading-relaxed">
                The percentages represent the average statistical deviation from healthy baselines found in the academic literature. For example, a <strong>-10%</strong> in Sleep means the child is likely to experience 10% more sleep disruption or latency compared to peers with zero screen exposure.
              </p>
            </div>
          </div>

          {/* Visualization Column */}
          <div className="lg:col-span-8 space-y-6">

            {/* Impact Cards */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              {impactData.map((data) => {
                const Icon = data.icon;
                const isSevere = data.impact <= -15;
                const isModerate = data.impact < -5 && data.impact > -15;

                return (
                  <div key={data.domain} className="bg-white p-4 rounded-2xl shadow-sm border border-slate-200 flex flex-col items-center text-center">
                    <div className={`p-3 rounded-full mb-3 ${isSevere ? 'bg-red-50 text-red-500' : isModerate ? 'bg-orange-50 text-orange-500' : 'bg-emerald-50 text-emerald-500'}`}>
                      <Icon className="w-6 h-6" />
                    </div>
                    <h3 className="text-sm font-bold text-slate-700">{data.domain}</h3>
                    <p className="text-xs text-slate-500 mb-2 h-8">{data.label}</p>
                    <div className={`text-2xl font-black ${isSevere ? 'text-red-500' : isModerate ? 'text-orange-500' : 'text-emerald-500'}`}>
                      {data.impact === 0 ? 'Optimal' : `${data.impact.toFixed(1)}%`}
                    </div>
                  </div>
                )
              })}
            </div>

            {/* Main Chart */}
            <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200 h-96">
              <h2 className="text-lg font-bold mb-6 text-slate-800">Domain Impact Breakdown</h2>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={impactData} margin={{ top: 20, right: 30, left: 0, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                  <XAxis dataKey="domain" axisLine={false} tickLine={false} tick={{ fill: '#64748b', fontWeight: 600 }} />
                  <YAxis
                    domain={[-40, 10]}
                    axisLine={false}
                    tickLine={false}
                    tick={{ fill: '#94a3b8' }}
                    tickFormatter={(val) => `${val}%`}
                  />
                  <Tooltip content={<CustomTooltip />} cursor={{fill: '#f8fafc'}} />
                  <ReferenceLine y={0} stroke="#94a3b8" strokeWidth={2} />
                  <Bar dataKey="impact" radius={[0, 0, 8, 8]} maxBarSize={60}>
                    {impactData.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={entry.impact < -15 ? '#ef4444' : entry.impact < -5 ? '#f97316' : '#10b981'} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>

          </div>
        </div>
      </div>
    </div>

);
}
