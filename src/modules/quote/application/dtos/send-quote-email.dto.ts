import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsOptional, IsString, MaxLength } from 'class-validator';

export class SendQuoteEmailDto {
  @ApiProperty({
    example: 'client@exemple.com',
    required: false,
    description: "Adresse de destination. Si omise, l'email renseigné sur le devis (ou du client) est utilisé.",
  })
  @IsEmail()
  @IsOptional()
  email?: string;

  @ApiProperty({
    required: false,
    example: 'Merci pour votre demande, voici notre meilleure offre.',
    description: "Message personnalisé affiché dans le corps de l'email.",
  })
  @IsString()
  @MaxLength(1000)
  @IsOptional()
  message?: string;
}
