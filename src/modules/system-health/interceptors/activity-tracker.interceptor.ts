import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable, tap } from 'rxjs';
import { ActivityTrackerService } from '../services/activity-tracker.service.js';

@Injectable()
export class ActivityTrackerInterceptor implements NestInterceptor {
  constructor(private readonly tracker: ActivityTrackerService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    const startedAt = Date.now();
    const req = context.switchToHttp().getRequest();
    const res = context.switchToHttp().getResponse();

    // Enregistrer la présence utilisateur dès que JwtAuthGuard a peuplé req.user
    const userId: string | undefined = req?.user?.userId ?? req?.user?.id;
    if (userId) {
      const forwardedFor = req.headers?.['x-forwarded-for'];
      const ip =
        (typeof forwardedFor === 'string' ? forwardedFor.split(',')[0].trim() : null) ??
        req.ip ??
        req.socket?.remoteAddress ??
        null;

      const shopId =
        req.query?.shopId ||
        req.params?.shopId ||
        req.body?.shopId ||
        null;

      this.tracker.touchUser({
        userId,
        role: req.user?.role ?? null,
        endpoint: `${req.method} ${req.route?.path ?? req.path ?? req.url}`,
        ip,
        userAgent: req.headers?.['user-agent'] ?? null,
        shopId: typeof shopId === 'string' ? shopId : null,
      });
    }

    return next.handle().pipe(
      tap({
        next: () => {
          const status = res?.statusCode ?? 200;
          this.tracker.recordHttpRequest(Date.now() - startedAt, status >= 500);
        },
        error: (err) => {
          const status = err?.status ?? err?.statusCode ?? 500;
          this.tracker.recordHttpRequest(Date.now() - startedAt, status >= 500);
        },
      }),
    );
  }
}
