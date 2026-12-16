import guides from './chapters.json';

export type Device = 'pc' | 'hp';
export type VideoId = keyof typeof guides;
type ByDevice<T> = Record<Device, T>;

type Chapter = {
	title: string;
	menu: string;
	at: ByDevice<number>;
	steps: (string | ByDevice<string>)[];
};

type Tutorial = {
	label: string;
	title: string;
	duration: ByDevice<number>;
	chapters: Chapter[];
};

export const videos: Record<VideoId, Tutorial> = guides;

export function tutorialMedia(id: VideoId, device: Device) {
	return `/media/tutorial/${device === 'hp' ? 'hp/' : ''}${id}`;
}
