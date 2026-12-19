import React from 'react';
import './Snowfall.css';

// Stable positions and negative delays keep the field populated from the first frame.
const flakes = Array.from({ length: 48 }, (_, i) => {
    const size = 1.5 + (i * 13 % 9) * .32;
    const duration = 24 - size * 3 + i % 4;
    return <i key={i} style={{
        left: `${(i * 61.803 + 3) % 100}%`,
        width: size, height: size,
        opacity: .13 + size * .065,
        animationDuration: `${duration}s`,
        animationDelay: `-${duration * ((i * 37 + 12) % 101) / 101}s`,
        '--drift': `${(i % 2 ? 1 : -1) * (12 + i * 19 % 38)}px`
    } as React.CSSProperties} />;
});

export default React.memo(function Snowfall() {
    return <div className="zvon-snow" aria-hidden="true">{flakes}</div>;
});
