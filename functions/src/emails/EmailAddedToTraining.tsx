import React from "react";

import {
  Html,
  Head,
  Body,
  Container,
  Heading,
  Text,
  Img,
} from "@react-email/components";

interface ReservationNotificationProps {
  userFirstName: string;
  course: string;
  date: string;
  startTime: string;
  endTime: string;
  lineNumber: number;
  promoCodesString: string;
  discipline: string;
}

export function ReservationNotification({
  userFirstName,
  course,
  date,
  startTime,
  endTime,
  lineNumber,
  promoCodesString,
  discipline,
}: ReservationNotificationProps) {
  return (
    <Html>
      <Head>
        <style>
          {`
          .ResCreatedText{
            color: #008000;
            font-size: 20px;
            font-weight: bold;
          }
          
          .heading{
            font-size: 28px;
          }

          p{
            font-size: 18px;
          }

          .body{
            display: flex;
            font-family: Helvetica, sans-serif;
          }

          .container{
            width: 80%;
            background-color: #fafafa;
            padding-left: 2vw;
            padding-right: 2vw;
            padding-top: 2vw;
            border-radius: 1vw;
            margin-top: 4vw;
            margin-bottom: 1vw;
          }
        
        `}
        </style>
      </Head>
      <Body className="body">
        <Container className="container">
          <Img
            src="cid:zsl-logo"
            alt="Ski Team Slovakia"
            width="100"
            style={{ paddingLeft: "1vw" }}
          />
          <Heading className="heading">Dobrý deň {userFirstName},</Heading>
          <Text>
            <p>
              <b>úspešne ste sa pridali na tréning. </b>
            </p>
            <p>
              {" "}
              Pridali ste sa ku <b>{discipline}</b> v deň <b>{date}</b> na
              tréning od <b>{startTime}</b> do <b>{endTime}</b> v trati{" "}
              <b>{lineNumber}</b> .
            </p>

            {/* variable discipline used as origin sport club which created reservation*/}

            {/* All of it under one condition: without a code there is
                nothing to use and nowhere to use it. */}
            {promoCodesString && (
              <>
                <p>
                  <b>Promo kód:</b>
                  <br />
                  {promoCodesString}
                </p>
                <p>Promokód použite na zakúpenie Vašich tréningových lístkov.</p>
                <p>
                  <b>Kód môžete uplatniť na: </b>
                  <a href="https://bachledka.skiperformance.com/sk/All-Year/store#/sk/All-Year/buy?is_promo=1&is_promo_offer=0&promo_connector_id=200">
                    Link na stránku.
                  </a>
                </p>
              </>
            )}

            <p> S pozdravom,</p>
          </Text>
          <Img
            src="cid:zsl-logo"
            alt="ZSL Logo"
            width="100"
            style={{ paddingBottom: "30px" }}
          />
        </Container>
      </Body>
    </Html>
  );
}

export default ReservationNotification;
