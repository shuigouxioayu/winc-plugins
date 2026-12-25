import { strings } from 'res/languages/i18next';

export const getLabel = (count: number): string => {
    if (count > 0) {
        return strings('all_apps_count', { count });
    }
    return strings('all_apps');
};

export const getDeviceLabel = (count: number): string => {
    if (count > 0) {
        return strings('all_devices_count', { count });
    }
    return strings('all_devices');
};
