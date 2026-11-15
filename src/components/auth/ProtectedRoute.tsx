import { useEffect } from 'react';
import { Navigate, Outlet } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { initPushNotifications } from '../../services/pushService';
import { AppLoader } from '../layout/AppLoader';

export const ProtectedRoute = () => {
    const { isAuthenticated, isLoading, user } = useAuth();

    useEffect(() => {
        if (isAuthenticated && user?.id) {
            initPushNotifications(user.id);
        }
    }, [isAuthenticated, user?.id]);

    if (isLoading) {
        return <AppLoader />;
    }

    if (!isAuthenticated || !user?.id || user.id.trim() === '') {
        return <Navigate to="/login" replace />;
    }

    return <Outlet />;
};
