import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { InitiatePaymentDto } from './dto/initiate-payment.dto';
import { PaymentWebhookDto } from './dto/webhook.dto';
import { PaymentsService } from './payments.service';
import { WebhookSignatureGuard } from './webhook-signature.guard';

@ApiTags('Payments')
@Controller('payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post('initiate')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Bron uchun to'lovni boshlash" })
  initiate(@CurrentUser() user: { userId: string; role: UserRole }, @Body() dto: InitiatePaymentDto) {
    return this.payments.initiatePayment(dto.bookingId, user.userId);
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "To'lov holatini ko'rish" })
  findOne(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: { userId: string; role: UserRole }) {
    return this.payments.findOne(id, user.userId, user.role);
  }

  // Webhook: JWT YO'Q, faqat HMAC imzo guard'i.
  @Post('webhook/:provider')
  @HttpCode(200)
  @UseGuards(WebhookSignatureGuard)
  @ApiOperation({ summary: 'Provider webhook (HMAC imzo bilan)' })
  webhook(@Param('provider') provider: string, @Body() dto: PaymentWebhookDto) {
    return this.payments.handleWebhook(provider, dto);
  }
}
