/**
 * Single source of truth for where a notification takes the user when clicked.
 * Used by the bell dropdown and the Notifications page.
 */
export interface NotificationLike {
  actionUrl?: string | null;
  actionType?: string | null;
  actionId?: string | null;
  type?: string | null;
}

export const getNotificationDestination = (notification: NotificationLike | null | undefined): string | null => {
  if (!notification) return null;
  const actionUrl = String(notification.actionUrl || '').trim();
  if (actionUrl) {
    if (/^https?:\/\//i.test(actionUrl)) return actionUrl;
    if (actionUrl.startsWith('/dashboard')) return actionUrl;
    return actionUrl.startsWith('/') ? `/dashboard${actionUrl}` : `/dashboard/${actionUrl}`;
  }
  const actionType = String(notification.actionType || '').toLowerCase().replace(/[- ]/g, '_');
  const actionId = notification.actionId ? encodeURIComponent(String(notification.actionId)) : '';
  switch (actionType) {
    case 'admission':
    case 'admission_billing':
      return actionId ? `/dashboard/admissions/${actionId}` : '/dashboard/admissions';
    case 'lab_result':
      return actionId ? `/dashboard/laboratory/${actionId}` : '/dashboard/laboratory';
    case 'scan_result':
      return actionId ? `/dashboard/scans/${actionId}` : '/dashboard/scans';
    case 'discharge':
    case 'referral':
      return actionId ? `/dashboard/attendance/${actionId}` : '/dashboard/attendance';
    case 'low_stock':
      return '/dashboard/stock';
    case 'appointment':
      return '/dashboard/appointments';
  }
  if (String(notification.type || '').toLowerCase() === 'appointment') return '/dashboard/appointments';
  return null;
};

export const openNotificationDestination = (destination: string, navigate: (to: string) => void): void => {
  if (/^https?:\/\//i.test(destination)) {
    window.open(destination, '_blank', 'noopener,noreferrer');
    return;
  }
  navigate(destination);
};
