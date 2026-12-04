import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsOptional } from 'class-validator';

export class SendReceiptEmailDto {
  @ApiProperty({
    example: 'client@exemple.com',
    required: false,
    description: "Adresse de destination. Si omise, l'email du client rattaché à la vente est utilisé.",
  })
  @IsEmail()
  @IsOptional()
  email?: string;
}
