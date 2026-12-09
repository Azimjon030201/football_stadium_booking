import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { OwnerService } from './owner.service';
import { OwnerBookingsQueryDto } from './dto/owner-bookings-query.dto';
// Loyihangizdagi mavjud guard/decorator'larga moslang:
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';

// Mavjud OwnerController (dashboard, stadiums) bo'lsa, faqat getBookings metodini qo'shing.
// @Controller('owner') + @Get('bookings') => /owner/bookings (namunadagidek 'owner/bookings'
// yozsangiz, yo'l /owner/owner/bookings bo'lib qoladi).
@Controller('owner')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.OWNER, UserRole.ADMIN)
export class OwnerController {
  constructor(private readonly owner: OwnerService) {}

  @Get('bookings')
  getBookings(
    @CurrentUser() user: { userId: string; role: UserRole },
    @Query() query: OwnerBookingsQueryDto,
  ) {
    // JWT strategy {userId, role} qaytaradi; servis esa {id, role} kutadi.
    return this.owner.getBookings({ id: user.userId, role: user.role }, query);
  }
}
