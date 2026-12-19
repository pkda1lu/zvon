import React from 'react';
import { Server, SERVER_PARTNERSHIP_LABELS } from '../types';
import { getAvatarUrl } from '../utils/avatar';
import { VideoIcon, GamepadIcon, CubeIcon, ShieldIcon } from './Icons';

type Props = Pick<Server, 'partnership' | 'partnerName' | 'partnerAvatar'>;

export default function PartnerBadge({ partnership, partnerName, partnerAvatar }: Props) {
    if (!partnership || !SERVER_PARTNERSHIP_LABELS[partnership]) return null;
    const category = SERVER_PARTNERSHIP_LABELS[partnership];
    const Icon = { streamer: VideoIcon, game: GamepadIcon, project: CubeIcon, company: ShieldIcon }[partnership];
    const src = partnerAvatar?.startsWith('blob:') ? partnerAvatar : getAvatarUrl(partnerAvatar);
    return (
        <span className="server-partnership-badge" data-partnership={partnership}
            title={[partnerName, 'Партнёр Звона', category].filter(Boolean).join(' · ')}>
            <span aria-hidden="true">
                {src ? <img src={src} alt="" width={14} height={14} style={{ borderRadius: '50%', objectFit: 'cover' }} />
                    : <Icon size={12} color="currentColor" />}
            </span>
            <span>{partnerName || `Партнёр · ${category}`}</span>
        </span>
    );
}
