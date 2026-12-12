import { Body, Controller, Get, Post, Query, Res } from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";
import { Public } from "@ticketing/auth-guard";
import type { Response } from "express";
import { MockGatewayService } from "./mock-gateway.service";

/**
 * Trang thanh toán GIẢ (mô phỏng sandbox.vnpayment.vn/paymentv2/vpcpay.html). Chỉ tồn tại khi cổng giả bật (404 nếu không).
 * Không có trong OpenAPI vì đây là bề mặt dev/demo, không phải API sản phẩm.
 */
@ApiExcludeController()
@Public()
@Controller("mock-gateway")
export class MockGatewayController {
  constructor(private readonly gateway: MockGatewayService) {}

  @Get("paymentv2/vpcpay.html")
  async checkout(@Query() query: Record<string, unknown>, @Res() res: Response): Promise<void> {
    const view = await this.gateway.checkout(query);
    res.status(view.status).type("html").setHeader("Cache-Control", "no-store");
    res.send(view.html);
  }

  @Post("paymentv2/decide")
  async decide(@Body() form: Record<string, unknown>, @Res() res: Response): Promise<void> {
    const view = await this.gateway.decideFromPage(form);
    res.status(view.status).type("html").setHeader("Cache-Control", "no-store");
    res.send(view.html);
  }
}
